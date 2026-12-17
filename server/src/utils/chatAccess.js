const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const HttpError = require('./httpError');

const isId = (v) => mongoose.isValidObjectId(v) && String(new mongoose.Types.ObjectId(String(v))) === String(v);

// The chat, if `userId` is one of its people; otherwise null. Every chat and message route/event goes through here.
const findChatFor = async (chatId, userId) => {
	if (!isId(chatId)) return null;
	return Chat.findOne({ _id: chatId, participants: userId });
};

const requireChatFor = async (chatId, userId) => {
	if (!isId(chatId)) throw new HttpError(400, 'Invalid chat id');
	const chat = await findChatFor(chatId, userId);
	if (!chat) throw new HttpError(404, 'Chat not found');
	return chat;
};

// Everybody in the chat except `userId`: one person in a direct chat, the rest of the members in a group
const otherParticipants = (chat, userId) => chat.participants.filter((p) => String(p._id || p) !== String(userId)).map((p) => p._id || p);

// The other person of a direct chat
const otherParticipant = (chat, userId) => otherParticipants(chat, userId)[0];

const isAdmin = (chat, userId) => !!chat.isGroup && (chat.admins || []).some((a) => String(a) === String(userId));

module.exports = { isId, findChatFor, requireChatFor, otherParticipant, otherParticipants, isAdmin };
