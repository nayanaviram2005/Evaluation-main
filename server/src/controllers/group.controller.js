// Group chats: create, rename, add / remove people, admins. Every change is announced in the chat as a system message
// ("Ann added Bob") and the new chat state is pushed to everybody who is in it.
const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor, isAdmin } = require('../utils/chatAccess');
const { toChatDto, presenceOf, MEMBER_FIELDS } = require('../utils/chatDto');
const { createSystemMessage } = require('../services/messageService');
const { emitToUser } = require('../socket/realtime');

const NAME_MAX = 60;

const cleanName = (raw) => {
	const name = String(raw ?? '').trim();
	if (!name || name.length > NAME_MAX) throw new HttpError(400, `Please give the group a name (up to ${NAME_MAX} characters)`);
	return name;
};

// Valid, existing, distinct user ids (not the caller)
const usersFrom = async (ids, callerId, label = 'members') => {
	const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) => id !== String(callerId));
	if (list.some((id) => !isId(id))) throw new HttpError(400, `Invalid ${label}`);
	const users = await User.find({ _id: { $in: list } }, { name: 1 }).lean();
	if (users.length !== list.length) throw new HttpError(404, 'Some of those people were not found');
	return users;
};

const requireGroup = async (chatId, userId) => {
	const chat = await requireChatFor(chatId, userId);
	if (!chat.isGroup) throw new HttpError(400, 'This is not a group chat');
	return chat;
};

const requireGroupAdmin = async (chatId, userId) => {
	const chat = await requireGroup(chatId, userId);
	if (!isAdmin(chat, userId)) throw new HttpError(403, 'Only a group admin can do that');
	return chat;
};

const nameOf = async (id) => (await User.findById(id, { name: 1 }).lean())?.name || 'Someone';

// Sends the chat's new state to everybody in it, each in their own view
const pushChat = async (chat) => {
	await chat.populate('participants', MEMBER_FIELDS);
	const online = await presenceOf([chat]);
	for (const p of chat.participants) emitToUser(p._id, 'chatUpdated', toChatDto(chat, p._id, {}, online));
};

// POST /api/chats/groups { name, memberIds }
const createGroup = asyncHandler(async (req, res) => {
	const name = cleanName(req.body.name);
	const members = await usersFrom(req.body.memberIds, req.user._id);
	if (members.length < 1) throw new HttpError(400, 'Add at least one other person');
	if (members.length + 1 > Chat.MAX_GROUP_MEMBERS) throw new HttpError(400, `A group can have up to ${Chat.MAX_GROUP_MEMBERS} people`);

	const chat = await Chat.create({
		isGroup: true,
		name,
		participants: [req.user._id, ...members.map((m) => m._id)],
		admins: [req.user._id],
		createdBy: req.user._id,
		pairKey: `group:${new mongoose.Types.ObjectId()}`,
	});
	await createSystemMessage({ chat, actorId: req.user._id, text: `${req.user.name} created the group "${name}"` });
	await pushChat(chat);
	await chat.populate('participants', MEMBER_FIELDS);
	res.status(201).json({ success: true, chat: toChatDto(chat, req.user._id, {}, await presenceOf([chat])) });
});

// PATCH /api/chats/:chatId { name }: admins only
const renameGroup = asyncHandler(async (req, res) => {
	const chat = await requireGroupAdmin(req.params.chatId, req.user._id);
	const name = cleanName(req.body.name);
	if (name !== chat.name) {
		chat.name = name;
		await chat.save();
		await createSystemMessage({ chat, actorId: req.user._id, text: `${req.user.name} renamed the group to "${name}"` });
		await pushChat(chat);
	}
	res.json({ success: true });
});

// POST /api/chats/:chatId/members { userIds }: admins only
const addMembers = asyncHandler(async (req, res) => {
	const chat = await requireGroupAdmin(req.params.chatId, req.user._id);
	const existing = new Set(chat.participants.map(String));
	const added = (await usersFrom(req.body.userIds, req.user._id, 'people')).filter((u) => !existing.has(String(u._id)));
	if (!added.length) throw new HttpError(400, 'Those people are already in the group');
	if (chat.participants.length + added.length > Chat.MAX_GROUP_MEMBERS) throw new HttpError(400, `A group can have up to ${Chat.MAX_GROUP_MEMBERS} people`);

	chat.participants.push(...added.map((u) => u._id));
	await chat.save();
	for (const u of added) await createSystemMessage({ chat, actorId: req.user._id, text: `${req.user.name} added ${u.name}` });
	await pushChat(chat);
	res.json({ success: true });
});

// DELETE /api/chats/:chatId/members/:userId: an admin removes someone, or anybody leaves (userId = themselves)
const removeMember = asyncHandler(async (req, res) => {
	const chat = await requireGroup(req.params.chatId, req.user._id);
	const targetId = String(req.params.userId);
	const leaving = targetId === String(req.user._id);
	if (!leaving && !isAdmin(chat, req.user._id)) throw new HttpError(403, 'Only a group admin can remove people');
	if (!chat.participants.some((p) => String(p) === targetId)) throw new HttpError(404, 'That person is not in the group');

	const targetName = leaving ? req.user.name : await nameOf(targetId);
	chat.participants = chat.participants.filter((p) => String(p) !== targetId);
	chat.admins = chat.admins.filter((a) => String(a) !== targetId);
	// A group is never left without an admin: the longest-standing member takes over
	if (chat.participants.length && !chat.admins.length) chat.admins = [chat.participants[0]];
	await chat.save();

	// The removed person loses access to the chat at once
	emitToUser(targetId, 'chatRemoved', { chatId: String(chat._id) });
	if (chat.participants.length) {
		await createSystemMessage({ chat, actorId: req.user._id, text: leaving ? `${targetName} left` : `${req.user.name} removed ${targetName}` });
		await pushChat(chat);
	}
	res.json({ success: true });
});

// PUT /api/chats/:chatId/admins/:userId { admin: boolean }: admins only
const setAdmin = asyncHandler(async (req, res) => {
	const chat = await requireGroupAdmin(req.params.chatId, req.user._id);
	const targetId = String(req.params.userId);
	if (!chat.participants.some((p) => String(p) === targetId)) throw new HttpError(404, 'That person is not in the group');
	const makeAdmin = req.body.admin !== false;
	const already = chat.admins.some((a) => String(a) === targetId);
	if (makeAdmin === already) return res.json({ success: true });
	if (!makeAdmin && chat.admins.length === 1) throw new HttpError(400, 'A group needs at least one admin');

	chat.admins = makeAdmin ? [...chat.admins, targetId] : chat.admins.filter((a) => String(a) !== targetId);
	await chat.save();
	const targetName = await nameOf(targetId);
	await createSystemMessage({ chat, actorId: req.user._id, text: makeAdmin ? `${req.user.name} made ${targetName} an admin` : `${req.user.name} removed ${targetName} as admin` });
	await pushChat(chat);
	res.json({ success: true });
});

module.exports = { createGroup, renameGroup, addMembers, removeMember, setAdmin };
