// Things you can do to a message after it was sent: edit, delete, react, star, forward.
// Every function gets the chat the caller already proved to be in (requireChatFor), then checks the message belongs to it.
const fs = require('fs/promises');
const path = require('path');
const mongoose = require('mongoose');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { emitToUser } = require('../socket/realtime');
const { UPLOAD_DIR } = require('../middleware/upload');
const User = require('../models/user.model');
const { assertEnvelope } = require('../utils/e2ee');
const { findChatFor, otherParticipants } = require('../utils/chatAccess');
const { createMessage, toDto } = require('./messageService');

const EDIT_WINDOW_MS = 15 * 60 * 1000; // the sender can edit for 15 minutes
const DELETE_WINDOW_MS = 60 * 60 * 1000; // "delete for everyone" works for 1 hour
const MAX_LENGTH = 4000;
const MAX_FORWARD_TARGETS = 5;

// One emoji (a picture, optionally with skin tone / joiners), nothing else: no text smuggled in as a "reaction"
const EMOJI = /^\p{Extended_Pictographic}(\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*$/u;

const participantsOf = (chat) => chat.participants.map(String);

// Finds the message in this chat that the caller can see; 404 otherwise (never reveals other chats' messages)
const requireMessage = async (chat, messageId, userId) => {
	const message = mongoose.isValidObjectId(messageId) ? await Message.findOne({ _id: messageId, chat: chat._id, deletedFor: { $ne: userId } }) : null;
	if (!message) throw new HttpError(404, 'Message not found');
	return message;
};

// Sends the changed message to everyone in the chat, each in their own view
const broadcastUpdate = async (chat, message) => {
	for (const id of participantsOf(chat)) emitToUser(id, 'messageUpdated', await toDto(message, id));
};

const editMessage = async ({ chat, userId, messageId, content }) => {
	const message = await requireMessage(chat, messageId, userId);
	if (String(message.sender) !== String(userId)) throw new HttpError(403, 'You can only edit your own messages');
	if (message.deletedAt) throw new HttpError(400, 'This message was deleted');
	if (Date.now() - message.createdAt.getTime() > EDIT_WINDOW_MS) throw new HttpError(400, 'Messages can only be edited for 15 minutes after sending');
	const text = String(content ?? '').trim();
	if (message.encrypted) {
		// an edit of an encrypted message must be ciphertext too, for the same two keys
		const receiverId = otherParticipants(chat, userId)[0];
		const [sender, receiver] = await Promise.all([User.findById(userId, { publicKeys: 1 }).lean(), User.findById(receiverId, { publicKeys: 1 }).lean()]);
		assertEnvelope(text, sender, receiver);
		message.content = text;
		message.editedAt = new Date();
		await message.save();
		await broadcastUpdate(chat, message);
		return message;
	}
	if (chat.encrypted) throw new HttpError(400, 'This chat is end-to-end encrypted: text must be encrypted by the app');
	if (!text && !message.attachments.length) throw new HttpError(400, 'Message is empty');
	if (text.length > MAX_LENGTH) throw new HttpError(400, `Message is too long (max ${MAX_LENGTH} characters)`);
	if (text === message.content) return message; // nothing changed: no "edited" label

	message.content = text;
	message.editedAt = new Date();
	await message.save();
	await broadcastUpdate(chat, message);
	return message;
};

// An uploaded file may be shared by several messages (forwarding copies the link), so only remove it when nobody else uses it
const removeUnusedFiles = async (attachments) => {
	for (const { url } of attachments) {
		if (!url?.startsWith('/uploads/') || (await Message.exists({ 'attachments.url': url }))) continue;
		// basename: the stored url is ours, but never let a path leave the uploads folder
		await fs.unlink(path.join(UPLOAD_DIR, path.basename(url))).catch(() => {});
	}
};

/** scope "me": hidden for the caller only. scope "everyone": sender only, within an hour; content and files are removed. */
const deleteMessage = async ({ chat, userId, messageId, scope }) => {
	const message = await requireMessage(chat, messageId, userId);
	if (scope === 'me') {
		await Message.updateOne({ _id: message._id }, { $addToSet: { deletedFor: userId } });
		// the caller's other apps hide it too
		emitToUser(userId, 'messageRemoved', { chatId: String(chat._id), messageId: String(message._id) });
		return;
	}
	if (scope !== 'everyone') throw new HttpError(400, 'scope must be "me" or "everyone"');
	if (String(message.sender) !== String(userId)) throw new HttpError(403, 'Only the sender can delete a message for everyone');
	if (message.deletedAt) return;
	if (Date.now() - message.createdAt.getTime() > DELETE_WINDOW_MS) throw new HttpError(400, 'Messages can only be deleted for everyone within 1 hour');

	const files = message.attachments.map((a) => ({ url: a.url }));
	Object.assign(message, { deletedAt: new Date(), content: '', attachments: [], reactions: [], starredBy: [] });
	await message.save();
	await removeUnusedFiles(files);
	await broadcastUpdate(chat, message);
};

/** One reaction per person: a new emoji replaces the old one, `null` removes it */
const setReaction = async ({ chat, userId, messageId, emoji }) => {
	const message = await requireMessage(chat, messageId, userId);
	if (message.deletedAt) throw new HttpError(400, 'This message was deleted');
	if (emoji !== null && (typeof emoji !== 'string' || !EMOJI.test(emoji))) throw new HttpError(400, 'Please send a single emoji');

	const mine = new mongoose.Types.ObjectId(String(userId));
	// One atomic update: drop my old reaction, add the new one. Two quick taps can't leave me with two.
	const updated = await Message.findOneAndUpdate(
		{ _id: message._id },
		[{ $set: { reactions: { $concatArrays: [{ $filter: { input: '$reactions', cond: { $ne: ['$$this.user', mine] } } }, emoji ? [{ user: mine, emoji }] : []] } } }],
		{ new: true }
	);
	await broadcastUpdate(chat, updated);
	return updated;
};

/** Stars are personal: only the caller's apps hear about it */
const setStarred = async ({ chat, userId, messageId, starred }) => {
	const message = await requireMessage(chat, messageId, userId);
	if (message.deletedAt) throw new HttpError(400, 'This message was deleted');
	const updated = await Message.findOneAndUpdate({ _id: message._id }, starred ? { $addToSet: { starredBy: userId } } : { $pull: { starredBy: userId } }, { new: true });
	emitToUser(userId, 'messageUpdated', await toDto(updated, userId));
	return updated;
};

/** Copies a message into other chats. Each target is checked on its own: the caller must be in it. */
const forwardMessage = async ({ chat, userId, messageId, targetChatIds }) => {
	const message = await requireMessage(chat, messageId, userId);
	if (message.deletedAt) throw new HttpError(400, 'This message was deleted');
	// ciphertext is tied to this chat's two keys; re-encrypting for another chat would need the sender's app
	if (message.encrypted) throw new HttpError(400, "Encrypted messages can't be forwarded");
	const ids = [...new Set((Array.isArray(targetChatIds) ? targetChatIds : []).map(String))];
	if (!ids.length || ids.length > MAX_FORWARD_TARGETS) throw new HttpError(400, `Choose between 1 and ${MAX_FORWARD_TARGETS} chats`);

	const results = [];
	for (const chatId of ids) {
		const target = await findChatFor(chatId, userId);
		if (!target) {
			results.push({ chatId, ok: false, error: 'Chat not found' });
			continue;
		}
		const { dto } = await createMessage({ chat: target, senderId: userId, content: message.content, attachments: message.attachments.map((a) => a.toObject()), forwarded: true });
		results.push({ chatId, ok: true, message: dto });
	}
	return results;
};

module.exports = { editMessage, deleteMessage, setReaction, setStarred, forwardMessage, EDIT_WINDOW_MS, DELETE_WINDOW_MS };
