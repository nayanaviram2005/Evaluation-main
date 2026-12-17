const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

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

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - `replyTo`: id of a message of the same chat that this one answers
 *  - `forwarded`: the message was copied from another chat
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [], replyTo = null, forwarded = false }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new HttpError(409, 'Message id already used');
	} else {
		if (replyTo) {
			// The original must be in this same chat and still exist (you can't answer what a stranger's chat holds)
			const original = mongoose.isValidObjectId(replyTo) && (await Message.findOne({ _id: replyTo, chat: chat._id, deletedAt: null, deletedFor: { $ne: senderId } }, { _id: 1 }).lean());
			if (!original) throw new HttpError(400, 'The message you are replying to was not found in this chat');
		}
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments, replyTo: replyTo || null, forwarded });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const receiverId = otherParticipant(chat, senderId);
	const [senderDto, receiverDto] = await Promise.all([toDto(message, senderId), toDto(message, receiverId)]);
	emitToUser(senderId, 'messageSent', senderDto);
	emitToUser(receiverId, 'newMessageReceived', receiverDto);
	return { message, dto: senderDto };
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
	};
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
	if (!rows.length) return [];
	await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });

	const bySender = new Map();
	for (const row of rows) {
		const key = String(row.sender);
		bySender.set(key, [...(bySender.get(key) || []), String(row._id)]);
	}
	for (const [senderId, ids] of bySender) {
		emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
	}
	return rows.map((r) => String(r._id));
};

module.exports = { createMessage, advanceStatus, toDtos, toDto, isOnline };
