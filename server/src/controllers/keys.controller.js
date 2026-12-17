// End-to-end encryption: public keys, the passphrase-wrapped key backup, and turning encryption on for a chat.
// The server only ever holds public keys and an opaque backup; see docs/ENCRYPTION.md.
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor, otherParticipant } = require('../utils/chatAccess');
const { toChatDto, presenceOf, MEMBER_FIELDS } = require('../utils/chatDto');
const { createSystemMessage } = require('../services/messageService');
const { emitToUser } = require('../socket/realtime');
const { cleanPublicJwk, fingerprintOf, currentKey, keyInfo, cleanBackup } = require('../utils/e2ee');
const Chat = require('../models/chat.model');

const MAX_KEYS = 20;

// GET /api/users/me/keys -> { publicKey, keyFingerprint, backup }  (my current public key and my wrapped private key, if I made a backup)
const getMyKeys = asyncHandler(async (req, res) => {
	const user = await User.findById(req.user._id, { publicKeys: 1, keyBackup: 1 }).select('+keyBackup');
	res.json({ success: true, ...keyInfo(user), backup: user.keyBackup || null });
});

// PUT /api/users/me/keys { publicKey, backup? }
// Publishes my public key (a new one becomes my current key; the older ones are kept so old messages can still be decrypted).
// `backup` replaces the stored backup. Without `publicKey` only the backup changes.
const putMyKeys = asyncHandler(async (req, res) => {
	const user = await User.findById(req.user._id).select('+keyBackup');
	let changed = false;
	if (req.body.publicKey) {
		const jwk = cleanPublicJwk(req.body.publicKey);
		const fingerprint = fingerprintOf(jwk);
		const existing = user.publicKeys.find((k) => k.fingerprint === fingerprint);
		if (!existing) {
			if (user.publicKeys.length >= MAX_KEYS) throw new HttpError(400, 'Too many key changes. Please contact support.');
			user.publicKeys.push({ fingerprint, jwk });
			changed = true;
		} else if (currentKey(user).fingerprint !== fingerprint) {
			// going back to an older key of mine (restored from a backup): make it the current one again
			user.publicKeys = [...user.publicKeys.filter((k) => k.fingerprint !== fingerprint), existing];
			changed = true;
		}
	}
	if (req.body.backup !== undefined) user.keyBackup = cleanBackup(req.body.backup);
	if (!currentKey(user)) throw new HttpError(400, 'Publish a public key first');
	await user.save();

	if (changed) {
		// People I chat with learn the new key now, so their next message is encrypted for it
		const chats = await Chat.find({ participants: user._id, isGroup: false }).populate('participants', MEMBER_FIELDS);
		for (const chat of chats) {
			const online = await presenceOf([chat]);
			for (const p of chat.participants) emitToUser(p._id, 'chatUpdated', toChatDto(chat, p._id, {}, online));
		}
	}
	res.json({ success: true, ...keyInfo(user), backup: user.keyBackup || null });
});

// GET /api/users/:userId/keys/:fingerprint? -> { publicKey, keyFingerprint }  a public key of someone (the current one without a fingerprint).
// Public keys are public: needed to read old messages written under a key the person has since replaced.
const getUserKey = asyncHandler(async (req, res) => {
	if (!isId(req.params.userId)) throw new HttpError(400, 'Invalid user id');
	const user = await User.findById(req.params.userId, { publicKeys: 1 });
	if (!user) throw new HttpError(404, 'User not found');
	const key = req.params.fingerprint ? user.publicKeys.find((k) => k.fingerprint === req.params.fingerprint) : currentKey(user);
	if (!key) throw new HttpError(404, 'No such key');
	res.json({ success: true, publicKey: key.jwk, keyFingerprint: key.fingerprint });
});

// PUT /api/chats/:chatId/encryption { enabled: true }: either person can turn it on, once both have published a key. It stays on.
const setEncryption = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	if (chat.isGroup) throw new HttpError(400, 'Group chats are not end-to-end encrypted');
	if (req.body.enabled !== true) throw new HttpError(400, 'Encryption can be turned on, not off');
	if (chat.encrypted) return res.json({ success: true, encrypted: true });

	const partner = await User.findById(otherParticipant(chat, req.user._id), { name: 1, publicKeys: 1 });
	const me = await User.findById(req.user._id, { name: 1, publicKeys: 1 });
	if (!currentKey(me)) throw new HttpError(409, 'Your encryption key is not set up on this device yet');
	if (!currentKey(partner)) throw new HttpError(409, `${partner.name} has not set up encryption yet. They need to open the app once with this version.`);

	chat.encrypted = true;
	await chat.save();
	await createSystemMessage({ chat, actorId: req.user._id, text: `${me.name} turned on end-to-end encryption. New messages in this chat are readable only on your devices.` });
	await chat.populate('participants', MEMBER_FIELDS);
	const online = await presenceOf([chat]);
	for (const p of chat.participants) emitToUser(p._id, 'chatUpdated', toChatDto(chat, p._id, {}, online));
	res.json({ success: true, encrypted: true });
});

module.exports = { getMyKeys, putMyKeys, getUserKey, setEncryption };
