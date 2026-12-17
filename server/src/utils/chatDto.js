const { onlineAmong } = require('../socket/realtime');
const { keyInfo } = require('./e2ee');

const MEMBER_FIELDS = 'name avatarUrl about lastSeenAt publicKeys';
const NO_SETTINGS = { pinned: false, muted: false, archived: false };

const toSettings = (row) => (row ? { pinned: !!row.pinned, muted: !!row.muted, archived: !!row.archived } : NO_SETTINGS);

/** Who, among the people in these chats, is online right now (on any server instance). Pass the result to toChatDto. */
const presenceOf = (chats) => onlineAmong(chats.flatMap((c) => c.participants.map((p) => p._id)));

/**
 * A chat as one viewer sees it. `chat.participants` must be populated with MEMBER_FIELDS.
 * Direct chat: `partner` is the other person. Group: `isGroup`, `name`, `members` and `admins`.
 */
const toChatDto = (chat, viewerId, extra = {}, online = new Set()) => {
	const base = {
		_id: String(chat._id),
		isGroup: !!chat.isGroup,
		lastActivityAt: chat.lastActivityAt,
		createdAt: chat.createdAt,
		settings: NO_SETTINGS,
		encrypted: !!chat.encrypted,
		...extra,
	};
	if (chat.isGroup) {
		return {
			...base,
			partner: null,
			name: chat.name,
			createdBy: chat.createdBy ? String(chat.createdBy) : null,
			admins: (chat.admins || []).map(String),
			members: chat.participants.map((p) => ({ ...p.toJSON(), online: online.has(String(p._id)) })),
		};
	}
	const partner = chat.participants.find((p) => String(p._id) !== String(viewerId));
	return { ...base, partner: partner ? { ...partner.toJSON(), ...keyInfo(partner), online: online.has(String(partner._id)) } : null };
};

module.exports = { toChatDto, presenceOf, toSettings, MEMBER_FIELDS, NO_SETTINGS };
