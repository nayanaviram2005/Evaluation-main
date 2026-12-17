const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { requireChatFor } = require('../utils/chatAccess');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus, toDtos, toDto } = require('../services/messageService');
const actions = require('../services/messageActions');
const { ENVELOPE_MAX } = require('../utils/e2ee');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_QUERY = 100;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const limitOf = (raw) => Math.min(Math.max(parseInt(raw, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);

// "older than this message" / "newer than this message" as a filter on (createdAt, _id), the same order the list uses
const olderThan = (m) => ({ $or: [{ createdAt: { $lt: m.createdAt } }, { createdAt: m.createdAt, _id: { $lt: m._id } }] });
const newerThan = (m) => ({ $or: [{ createdAt: { $gt: m.createdAt } }, { createdAt: m.createdAt, _id: { $gt: m._id } }] });

const cursorMessage = async (chat, id, label) => {
	const cursor = id ? await Message.findOne({ _id: id, chat: chat._id }, { createdAt: 1 }).lean().catch(() => null) : null;
	if (!cursor) throw new HttpError(400, `Unknown "${label}" message`);
	return cursor;
};

// GET /api/messages/:chatId?limit=50&before=<id> | after=<id> | around=<id>
//   (nothing)  the latest page
//   before     the page just older than that message: for scrolling up
//   after      the page just newer than that message: for scrolling down after a jump
//   around     a window with that message in the middle: to jump to a search result or a quoted message
// Always oldest first. `hasMore`: older messages exist. `hasNewer`: newer messages exist.
const listMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const limit = limitOf(req.query.limit);
	const base = { chat: chat._id, deletedFor: { $ne: req.user._id } };
	const older = (extra) => Message.find({ ...base, ...extra }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
	const newer = (extra, n = limit) => Message.find({ ...base, ...extra }).sort({ createdAt: 1, _id: 1 }).limit(n + 1).lean();

	let page;
	let hasMore = false;
	let hasNewer = false;
	if (req.query.after) {
		const rows = await newer(newerThan(await cursorMessage(chat, req.query.after, 'after')));
		hasNewer = rows.length > limit;
		page = rows.slice(0, limit);
		hasMore = true; // the caller already holds what is before
	} else if (req.query.around) {
		const target = await Message.findOne({ _id: req.query.around, ...base }).lean().catch(() => null);
		if (!target) throw new HttpError(404, 'Message not found');
		const half = Math.max(Math.floor(limit / 2), 1);
		const [before, after] = await Promise.all([
			Message.find({ ...base, ...olderThan(target) }).sort({ createdAt: -1, _id: -1 }).limit(half + 1).lean(),
			Message.find({ ...base, ...newerThan(target) }).sort({ createdAt: 1, _id: 1 }).limit(half + 1).lean(),
		]);
		hasMore = before.length > half;
		hasNewer = after.length > half;
		page = [...before.slice(0, half).reverse(), target, ...after.slice(0, half)];
	} else {
		const rows = await older(req.query.before ? olderThan(await cursorMessage(chat, req.query.before, 'before')) : {});
		hasMore = rows.length > limit;
		page = rows.slice(0, limit).reverse();
	}
	res.json({ success: true, messages: await toDtos(page, req.user._id), hasMore, hasNewer });
});

// GET /api/messages/search/:chatId?q=text&before=<id>&limit=20: matches in one chat, newest first, paged with `before`
// Uses the (chat, createdAt) index to narrow to the chat, then matches the text (case-insensitive, escaped: no regex injection).
const searchMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const q = String(req.query.q || '').trim();
	if (!q) return res.json({ success: true, results: [], hasMore: false });
	if (q.length > MAX_QUERY) throw new HttpError(400, `Search text is too long (max ${MAX_QUERY} characters)`);
	const limit = Math.min(limitOf(req.query.limit), 50);

	// encrypted messages are ciphertext here: the server cannot search them (the app searches what it has decrypted)
	const filter = { chat: chat._id, deletedAt: null, encrypted: { $ne: true }, deletedFor: { $ne: req.user._id }, content: { $regex: escapeRegex(q), $options: 'i' } };
	if (req.query.before) Object.assign(filter, olderThan(await cursorMessage(chat, req.query.before, 'before')));
	const rows = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
	res.json({ success: true, results: await toDtos(rows.slice(0, limit), req.user._id), hasMore: rows.length > limit });
});

// GET /api/messages/starred?before=<id>: my starred messages, newest first
const listStarred = asyncHandler(async (req, res) => {
	const limit = limitOf(req.query.limit);
	const filter = { starredBy: req.user._id, deletedAt: null, deletedFor: { $ne: req.user._id } };
	if (req.query.before) {
		const cursor = await Message.findOne({ _id: req.query.before, starredBy: req.user._id }, { createdAt: 1 }).lean().catch(() => null);
		if (!cursor) throw new HttpError(400, 'Unknown "before" message');
		Object.assign(filter, olderThan(cursor));
	}
	const rows = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
	res.json({ success: true, messages: await toDtos(rows.slice(0, limit), req.user._id), hasMore: rows.length > limit });
});

// PUT /api/messages/read/:chatId: I opened the chat, so everything the other person sent is read
const markChatRead = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const updated = await advanceStatus({ chatId: chat._id, receiverId: req.user._id, status: 'read' });
	res.json({ success: true, updated: updated.length });
});

// POST /api/messages/attachments (multipart: chatId, content?, id?, replyTo?, files[])
const sendAttachments = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.body.chatId, req.user._id);
	const files = req.files || [];
	if (!files.length) throw new HttpError(400, 'Please choose at least one file');
	const attachments = files.map((f) => ({
		url: `/uploads/${f.filename}`,
		name: f.originalname,
		kind: kindOfMime(f.mimetype),
		mimetype: f.mimetype,
		size: f.size,
	}));
	const { dto } = await createMessage({
		chat,
		senderId: req.user._id,
		id: req.body.id,
		content: String(req.body.content || '').trim().slice(0, req.body.encrypted === 'true' ? ENVELOPE_MAX : 4000),
		attachments,
		replyTo: req.body.replyTo || null,
		encrypted: req.body.encrypted === 'true',
	});
	res.status(201).json({ success: true, message: dto });
});

// The routes below act on one message. The chat comes from the message's `chat` in the URL, so the participant check is the same one.
// PATCH  /api/messages/:chatId/:messageId           { content }       edit (sender, 15 min)
// DELETE /api/messages/:chatId/:messageId?scope=me|everyone
// PUT    /api/messages/:chatId/:messageId/reaction  { emoji | null }
// PUT    /api/messages/:chatId/:messageId/star      { starred }
// POST   /api/messages/:chatId/:messageId/forward   { chatIds }
const withChat = (handler) => asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	await handler({ req, res, chat, userId: req.user._id, messageId: req.params.messageId });
});

const edit = withChat(async ({ req, res, chat, userId, messageId }) => {
	const message = await actions.editMessage({ chat, userId, messageId, content: req.body.content });
	res.json({ success: true, message: await toDto(message, userId) });
});

const remove = withChat(async ({ req, res, chat, userId, messageId }) => {
	await actions.deleteMessage({ chat, userId, messageId, scope: req.query.scope });
	res.json({ success: true });
});

const react = withChat(async ({ req, res, chat, userId, messageId }) => {
	const message = await actions.setReaction({ chat, userId, messageId, emoji: req.body.emoji ?? null });
	res.json({ success: true, message: await toDto(message, userId) });
});

const star = withChat(async ({ req, res, chat, userId, messageId }) => {
	const message = await actions.setStarred({ chat, userId, messageId, starred: req.body.starred !== false });
	res.json({ success: true, message: await toDto(message, userId) });
});

const forward = withChat(async ({ req, res, chat, userId, messageId }) => {
	res.json({ success: true, results: await actions.forwardMessage({ chat, userId, messageId, targetChatIds: req.body.chatIds }) });
});

module.exports = { listMessages, searchMessages, listStarred, markChatRead, sendAttachments, edit, remove, react, star, forward };
