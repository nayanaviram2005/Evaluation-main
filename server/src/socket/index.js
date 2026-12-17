const { Server } = require('socket.io');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const env = require('../config/env');
const { verifyToken } = require('../utils/token');
const { findChatFor, otherParticipants } = require('../utils/chatAccess');
const { setIO, userRoom, emitToUser, onlineAmong, isOnline } = require('./realtime');
const { createMessage, advanceStatus } = require('../services/messageService');
const { SocketLimiter, fromEnv } = require('../utils/rateLimiter');

const MAX_LENGTH = 4000;
const { ENVELOPE_MAX } = require('../utils/e2ee');

// Everybody I share a chat with (the other person of each direct chat, all members of my groups), once each
const partnerIdsOf = async (userId) => {
	const chats = await Chat.find({ participants: userId }, { participants: 1 }).lean();
	return [...new Set(chats.flatMap((c) => c.participants.map(String)))].filter((p) => p !== String(userId));
};

/**
 * Socket events (client -> server)
 *   newMessage { chatId, message, _id, replyTo?, encrypted? }   send a text message; `_id` is made up by the sender's app.
 *     In an end-to-end encrypted chat `message` is ciphertext and `encrypted` must be true (ack code KEYS_CHANGED: refresh keys, encrypt again)
 *   message_delivered { chatId, messageIds }  my app has these messages
 *   messages_read { chatId, messageIds }      I'm looking at these messages
 *   typing { chatId } / stopTyping { chatId }
 *   newMessage and typing are rate limited per user. A refused newMessage is acked { ok: false, code, error, retryAfterMs? } with code
 *   RATE_LIMITED (too fast, retry after retryAfterMs), COOLDOWN (kept hammering) or SPAM_DUPLICATE (same text again and again).
 * Socket events (server -> client)
 *   messageSent, newMessageReceived           a message (to the sender's apps / the receiver's apps)
 *   messageUpdated message DTO                edited / deleted for everyone / reactions changed (everyone in the chat), starred (only me)
 *   messageRemoved { chatId, messageId }      deleted for me (only my apps)
 *   messages_status { chatId, messageIds, status }   ticks changed (to the sender's apps)
 *   typing / stopTyping { chatId, senderId }
 *   rateLimited { event: 'typing', retryAfterMs }     your typing events are being dropped (sent at most every 5 s)
 *   chatUpdated chat DTO                       a group changed (name, members, admins): to everybody in it
 *   chatRemoved { chatId }                    I was removed from a group (or left it)
 *   isOnline { userId, online, lastSeenAt? }, onlineUsers [ids]
 *   userUpdated { _id, name, about, avatarUrl }       someone I chat with (or I, on another app) changed their profile
 */
const setupSocket = (httpServer, { limits, presenceGraceMs = Number(process.env.PRESENCE_GRACE_MS ?? 500) } = {}) => {
	// Per-user limits for newMessage and typing (see utils/rateLimiter.js); tests pass their own numbers
	const limiter = new SocketLimiter(limits || fromEnv());
	const io = new Server(httpServer, {
		cors: { origin: env.clientOrigins, credentials: true },
		// A frozen app is dropped after at most ~25 s, so events stop going to dead sockets
		pingInterval: 15000,
		pingTimeout: 10000,
	});
	setIO(io);
	io.on('close', () => limiter.stop());

	io.use((socket, next) => {
		try {
			const payload = verifyToken(socket.handshake.auth?.token);
			socket.data.userId = String(payload.sub);
			next();
		} catch {
			next(new Error('unauthorized'));
		}
	});

	io.on('connection', (socket) => {
		const me = socket.data.userId;
		socket.join(userRoom(me));

		socket.on('newMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const content = String(payload.message ?? '').trim();
				if (!content) return reply({ ok: false, error: 'Message is empty' });
				if (content.length > (payload.encrypted ? ENVELOPE_MAX : MAX_LENGTH)) return reply({ ok: false, error: `Message is too long (max ${MAX_LENGTH} characters)` });
					// Before any database work, so a flood costs almost nothing. Rate-limited sends are NOT stored.
					const verdict = limiter.checkMessage(me, content);
					if (!verdict.ok) return reply(verdict);
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				// The receiver comes from the chat, never from the client
				await createMessage({ chat, senderId: me, id: payload._id, content, replyTo: payload.replyTo || null, encrypted: payload.encrypted === true });
				reply({ ok: true });
			} catch (err) {
				console.error('[socket] newMessage failed:', err.message);
				// HttpError messages are written for people ("reply not found"); anything else stays vague
					reply({ ok: false, error: err.status && err.status < 500 ? err.message : 'Could not send the message', code: err.code });
			}
		});

		const statusHandler = (status) => async (payload = {}) => {
			try {
				const chat = await findChatFor(payload.chatId, me);
				if (!chat || !Array.isArray(payload.messageIds) || !payload.messageIds.length) return;
				await advanceStatus({ chatId: chat._id, receiverId: me, messageIds: payload.messageIds.slice(0, 500), status });
			} catch (err) {
				console.error(`[socket] ${status} failed:`, err.message);
			}
		};
		socket.on('message_delivered', statusHandler('delivered'));
		socket.on('messages_read', statusHandler('read'));

		const typingHandler = (event) => async ({ chatId } = {}) => {
			// Typing is cosmetic: over the limit it is dropped, and the sender is told now and then why
			const taken = event === 'typing' ? limiter.take('typing', me) : { ok: true };
			if (!taken.ok) {
				if (limiter.shouldNotify(me)) socket.emit('rateLimited', { event: 'typing', retryAfterMs: taken.retryAfterMs });
				return;
			}
			try {
				const chat = await findChatFor(chatId, me);
				if (chat) otherParticipants(chat, me).forEach((p) => emitToUser(p, event, { chatId: String(chat._id), senderId: me }));
			} catch {
				/* typing is best effort */
			}
		};
		socket.on('typing', typingHandler('typing'));
		socket.on('stopTyping', typingHandler('stopTyping'));

		socket.on('disconnect', async () => {
			try {
				// Wait a moment before declaring someone offline: a page refresh or a flaky connection reconnects within it, and with
				// several server instances two of a person's apps closing together could each still see the other one open.
				if (presenceGraceMs > 0) await new Promise((resolve) => setTimeout(resolve, presenceGraceMs));
				if (await isOnline(me)) return; // another app of this person is (still) open, on this or any other instance
				await User.updateOne({ _id: me }, { $set: { lastSeenAt: new Date() } });
				(await partnerIdsOf(me)).forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: false }));
			} catch (err) {
				console.error('[socket] disconnect cleanup failed:', err.message);
			}
		});

		// Handlers above are registered before anything is awaited, so an event sent right after connecting is never lost
		(async () => {
			try {
				const partners = await partnerIdsOf(me);
				// Tell the people I chat with that I am here. A second app of mine repeats it, which is harmless: clients treat it as a set.
				// (Working out "first app" would mean asking every server instance, and two simultaneous connects could both think they are second.)
				partners.forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: true }));
				const online = await onlineAmong(partners);
				socket.emit('onlineUsers', partners.filter((p) => online.has(p)));

				// Messages that arrived while I was offline are now delivered
				const chats = await Chat.find({ participants: me }, { _id: 1 }).lean();
				for (const chat of chats) await advanceStatus({ chatId: chat._id, receiverId: me, status: 'delivered' });
			} catch (err) {
				console.error('[socket] connect setup failed:', err.message);
			}
		})();
	});

	return io;
};

module.exports = setupSocket;
