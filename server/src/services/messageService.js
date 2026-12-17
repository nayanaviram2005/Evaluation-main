const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const HttpError = require('../utils/httpError');
const { assertEnvelope } = require('../utils/e2ee');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser } = require('../socket/realtime');
const { otherParticipants } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const lowerStatuses = (status) => Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]);

/**
 * Turns messages into DTOs for one reader. The quoted originals of replies are loaded in one query.
 * Always use this (not toMessageDto directly) for a list, so replies show their quote.
 */
const toDtos = async (messages, viewerId) => {
	const replyIds = [...new Set(messages.map((m) => m.replyTo).filter(Boolean).map(String))];
	const originals = replyIds.length ? await Message.find({ _id: { $in: replyIds } }).lean() : [];
	const byId = new Map(originals.map((o) => [String(o._id), o]));
	return messages.map((m) => toMessageDto(m, viewerId, m.replyTo ? byId.get(String(m.replyTo)) : null));
};

const toDto = async (message, viewerId) => (await toDtos([message], viewerId))[0];

// Encrypted chats take only ciphertext for text (a plain caption would defeat the point); a plain chat takes no ciphertext.
const assertEncryption = async ({ chat, senderId, content, encrypted }) => {
	if (encrypted && !chat.encrypted) throw new HttpError(400, 'This chat is not encrypted');
	if (!chat.encrypted) return;
	if (content && !encrypted) throw new HttpError(400, 'This chat is end-to-end encrypted: text must be encrypted by the app');
	if (!encrypted) return; // a file with no caption
	const receiverId = otherParticipants(chat, senderId)[0];
	const [sender, receiver] = await Promise.all([User.findById(senderId, { publicKeys: 1 }).lean(), User.findById(receiverId, { publicKeys: 1 }).lean()]);
	assertEnvelope(content, sender, receiver);
};

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receivers all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - `replyTo`: id of a message of the same chat that this one answers
 *  - `forwarded`: the message was copied from another chat
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    everybody else in the chat gets `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [], replyTo = null, forwarded = false, encrypted = false }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new HttpError(409, 'Message id already used');
	} else {
		await assertEncryption({ chat, senderId, content, encrypted });
		if (replyTo) {
			// The original must be in this same chat and still exist (you can't answer what a stranger's chat holds)
			const original = mongoose.isValidObjectId(replyTo) && (await Message.findOne({ _id: replyTo, chat: chat._id, deletedAt: null, deletedFor: { $ne: senderId } }, { _id: 1 }).lean());
			if (!original) throw new HttpError(400, 'The message you are replying to was not found in this chat');
		}
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments, replyTo: replyTo || null, forwarded, encrypted: !!encrypted });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const senderDto = await toDto(message, senderId);
	emitToUser(senderId, 'messageSent', senderDto);
	for (const receiverId of otherParticipants(chat, senderId)) emitToUser(receiverId, 'newMessageReceived', await toDto(message, receiverId));
	return { message, dto: senderDto };
};

/** A notice in a group ("Ann added Bob"). Everyone in the chat gets it as a normal new message; it has no ticks. */
const createSystemMessage = async ({ chat, actorId, text }) => {
	const message = await Message.create({ chat: chat._id, sender: actorId, content: text, type: 'system', status: 'read' });
	await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	for (const id of chat.participants) emitToUser(id, 'newMessageReceived', toMessageDto(message, id));
	return message;
};

const notifySenders = (chatId, rows, status) => {
	const bySender = new Map();
	for (const row of rows) bySender.set(String(row.sender), [...(bySender.get(String(row.sender)) || []), String(row._id)]);
	for (const [senderId, ids] of bySender) emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
};

// Direct chat: the one other person did it, so the message moves straight to `status`
const advanceDirect = async (filter, chatId, status) => {
	const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
	if (!rows.length) return [];
	await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });
	notifySenders(chatId, rows, status);
	return rows.map((r) => String(r._id));
};

// Group: remember who has it / has read it. The message only becomes "delivered" / "read" when EVERYONE else has.
const advanceGroup = async (chat, receiverId, filter, status) => {
	const receiver = new mongoose.Types.ObjectId(String(receiverId));
	const field = status === 'read' ? 'readBy' : 'deliveredTo';
	const rows = await Message.find({ ...filter, type: 'text', [field]: { $ne: receiver } }, { _id: 1, sender: 1 }).lean();
	const changed = [];
	for (const row of rows) {
		// Reading a message also means you have it
		const updated = await Message.findOneAndUpdate({ _id: row._id }, { $addToSet: status === 'read' ? { readBy: receiver, deliveredTo: receiver } : { deliveredTo: receiver } }, { new: true });
		const others = chat.participants.filter((p) => String(p) !== String(updated.sender));
		const all = (list) => others.every((p) => (list || []).some((x) => String(x) === String(p)));
		const next = all(updated.readBy) ? 'read' : all(updated.deliveredTo) ? 'delivered' : 'sent';
		if (STATUS_RANK[next] > STATUS_RANK[updated.status]) {
			await Message.updateOne({ _id: updated._id }, { $set: { status: next } });
			changed.push({ _id: updated._id, sender: updated.sender, status: next });
		}
	}
	// one event per resulting status, so a sender is told "delivered" and "read" correctly
	for (const next of ['delivered', 'read']) notifySenders(chat._id, changed.filter((c) => c.status === next), next);
	return rows.map((r) => String(r._id));
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that were touched. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const chat = await Chat.findById(chatId).lean();
	if (!chat) return [];
	const filter = { chat: chatId, sender: { $ne: receiverId }, type: 'text' };
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };
	if (chat.isGroup) return advanceGroup(chat, receiverId, { ...filter, status: { $in: lowerStatuses(status) } }, status);
	return advanceDirect({ ...filter, status: { $in: lowerStatuses(status) } }, chatId, status);
};

module.exports = { assertEncryption, createMessage, createSystemMessage, advanceStatus, toDtos, toDto };
