const fs = require('fs/promises');
const path = require('path');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { UPLOAD_DIR } = require('../middleware/upload');
const { emitToUser } = require('../socket/realtime');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// People you can start a chat with. GET /api/users?search=ann
const searchUsers = asyncHandler(async (req, res) => {
	const search = String(req.query.search || '').trim().slice(0, 60);
	const filter = { _id: { $ne: req.user._id } };
	if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { email: search.toLowerCase() }];
	const users = await User.find(filter).sort({ name: 1 }).limit(30);
	res.json({ success: true, users });
});

const removeFile = (url) => (url?.startsWith('/uploads/') ? fs.unlink(path.join(UPLOAD_DIR, path.basename(url))).catch(() => {}) : Promise.resolve());

// PATCH /api/users/me (multipart or JSON): name, about, avatar (file) or removeAvatar=true
// Only these fields can change: email and password are not editable here, whatever the client sends.
const updateMe = asyncHandler(async (req, res) => {
	const user = req.user;
	const previousAvatar = user.avatarUrl;
	const { name, about, removeAvatar } = req.body;

	if (name !== undefined) {
		const clean = String(name).trim();
		if (!clean || clean.length > 60) throw new HttpError(400, 'Please enter your name (up to 60 characters)');
		user.name = clean;
	}
	if (about !== undefined) {
		const clean = String(about).trim();
		if (clean.length > 140) throw new HttpError(400, 'About can be up to 140 characters');
		user.about = clean;
	}
	if (req.file) user.avatarUrl = `/uploads/${req.file.filename}`;
	else if (removeAvatar === 'true' || removeAvatar === true) user.avatarUrl = '';

	await user.save();
	if (previousAvatar && previousAvatar !== user.avatarUrl) await removeFile(previousAvatar);

	// Everyone I chat with (and my other apps) sees the new name / picture without reloading
	const chats = await Chat.find({ participants: user._id }, { participants: 1 }).lean();
	const profile = { _id: String(user._id), name: user.name, about: user.about, avatarUrl: user.avatarUrl };
	const audience = new Set([String(user._id)]);
	chats.forEach((c) => c.participants.forEach((p) => audience.add(String(p))));
	audience.forEach((id) => emitToUser(id, 'userUpdated', profile));

	res.json({ success: true, user });
});

module.exports = { searchUsers, updateMe };
