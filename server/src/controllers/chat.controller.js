const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const ChatSetting = require('../models/chatSetting.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor } = require('../utils/chatAccess');
const { toChatDto, presenceOf, toSettings, MEMBER_FIELDS } = require('../utils/chatDto');
const { emitToUser } = require('../socket/realtime');

// POST /api/chats { userId }: opens the direct chat with that person, creating it the first time
const accessChat = asyncHandler(async (req, res) => {
	const { userId } = req.body;
	if (!isId(userId)) throw new HttpError(400, 'A valid user id is required');
	if (String(userId) === String(req.user._id)) throw new HttpError(400, "You can't chat with yourself");
	if (!(await User.exists({ _id: userId }))) throw new HttpError(404, 'User not found');

	const pairKey = Chat.makePairKey(req.user._id, userId);
	let created = false;
	let chat = await Chat.findOne({ pairKey });
	if (!chat) {
		try {
			chat = await Chat.create({ participants: [req.user._id, userId], pairKey });
			created = true;
		} catch (err) {
			if (err.code !== 11000) throw err; // both people pressed "new chat" at once: use the one that won
			chat = await Chat.findOne({ pairKey });
		}
	}
	await chat.populate('participants', MEMBER_FIELDS);
	res.status(created ? 201 : 200).json({ success: true, chat: toChatDto(chat, req.user._id, {}, await presenceOf([chat])) });
});

// Unread messages per chat for me. A direct message is unread until its status is "read"; in a group, until I am in `readBy`.
const unreadCounts = async (chats, me) => {
	const direct = chats.filter((c) => !c.isGroup).map((c) => c._id);
	const groups = chats.filter((c) => c.isGroup).map((c) => c._id);
	const rows = await Message.aggregate([
		{
			$match: {
				sender: { $ne: me },
				type: 'text',
				deletedAt: null,
				deletedFor: { $ne: me },
				$or: [
					{ chat: { $in: direct }, status: { $ne: 'read' } },
					{ chat: { $in: groups }, readBy: { $ne: me } },
				],
			},
		},
		{ $group: { _id: '$chat', count: { $sum: 1 } } },
	]);
	return new Map(rows.map((u) => [String(u._id), u.count]));
};

// GET /api/chats: my chats, newest activity first, each with its last message, how many messages I haven't read, and my settings
const listChats = asyncHandler(async (req, res) => {
	const me = new mongoose.Types.ObjectId(String(req.user._id));
	const chats = await Chat.find({ participants: me }).sort({ lastActivityAt: -1 }).populate('participants', MEMBER_FIELDS);
	if (!chats.length) return res.json({ success: true, chats: [] });

	const chatIds = chats.map((c) => c._id);
	const [latest, unreadBy, settingRows] = await Promise.all([
		Message.aggregate([
			{ $match: { chat: { $in: chatIds }, deletedFor: { $ne: me } } },
			{ $sort: { createdAt: -1 } },
			{
				$group: {
					_id: '$chat',
					content: { $first: '$content' },
					hasAttachments: { $first: { $gt: [{ $size: { $ifNull: ['$attachments', []] } }, 0] } },
					deleted: { $first: { $ne: [{ $ifNull: ['$deletedAt', null] }, null] } },
					messageId: { $first: '$_id' },
					senderId: { $first: '$sender' },
					type: { $first: '$type' },
					encrypted: { $first: '$encrypted' },
					status: { $first: '$status' },
					createdAt: { $first: '$createdAt' },
				},
			},
		]),
		unreadCounts(chats, me),
		ChatSetting.find({ user: me, chat: { $in: chatIds } }).lean(),
	]);
	const online = await presenceOf(chats);
	const latestBy = new Map(latest.map((m) => [String(m._id), m]));
	const settingsBy = new Map(settingRows.map((s) => [String(s.chat), s]));

	res.json({
		success: true,
		chats: chats.map((chat) => {
			const last = latestBy.get(String(chat._id));
			return toChatDto(chat, me, {
				lastMessage: last
					? { _id: String(last.messageId), content: last.content, hasAttachments: last.hasAttachments, deleted: last.deleted, type: last.type, encrypted: !!last.encrypted, senderId: String(last.senderId), status: last.status, createdAt: last.createdAt }
					: null,
				unreadCount: unreadBy.get(String(chat._id)) || 0,
				settings: toSettings(settingsBy.get(String(chat._id))),
			}, online);
		}),
	});
});

// GET /api/chats/:chatId
const getChat = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	await chat.populate('participants', MEMBER_FIELDS);
	const setting = await ChatSetting.findOne({ user: req.user._id, chat: chat._id }).lean();
	res.json({ success: true, chat: toChatDto(chat, req.user._id, { settings: toSettings(setting) }, await presenceOf([chat])) });
});

// PUT /api/chats/:chatId/settings { pinned?, muted?, archived? }: my own settings for this chat; the others are not told
const updateSettings = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const changes = {};
	for (const key of ['pinned', 'muted', 'archived']) {
		if (req.body[key] === undefined) continue;
		if (typeof req.body[key] !== 'boolean') throw new HttpError(400, `${key} must be true or false`);
		changes[key] = req.body[key];
	}
	if (!Object.keys(changes).length) throw new HttpError(400, 'Nothing to change');
	const row = await ChatSetting.findOneAndUpdate({ user: req.user._id, chat: chat._id }, { $set: changes }, { upsert: true, new: true });
	const settings = toSettings(row);
	// my other apps (phone and laptop) update at once
	emitToUser(req.user._id, 'chatSettings', { chatId: String(chat._id), ...settings });
	res.json({ success: true, settings });
});

module.exports = { accessChat, listChats, getChat, updateSettings };
