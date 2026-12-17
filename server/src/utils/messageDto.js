// The shape of a message on the wire (REST and sockets use the same one).
// It is made for one reader (`viewerId`): "starred" is personal, and a message deleted for everyone has lost its content.
const PREVIEW_LENGTH = 140;

const asObject = (m) => (m && typeof m.toObject === 'function' ? m.toObject() : m);

/** The small quote shown above a reply. `original` is the replied-to message (or null if it is gone). */
const toReplyPreview = (original) => {
	const o = asObject(original);
	if (!o) return null;
	const deleted = !!o.deletedAt;
	return {
		_id: String(o._id),
		sender: String(o.sender?._id || o.sender),
		// a ciphertext cut short could not be decrypted, so an encrypted original is sent whole and the app decrypts it
		content: deleted ? '' : o.encrypted ? o.content || '' : (o.content || '').slice(0, PREVIEW_LENGTH),
		encrypted: !deleted && !!o.encrypted,
		attachmentKind: deleted ? null : o.attachments?.[0]?.kind || null,
		deleted,
	};
};

const toMessageDto = (m, viewerId, replyOriginal = null) => {
	const o = asObject(m);
	const deleted = !!o.deletedAt;
	const viewer = viewerId ? String(viewerId) : null;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: deleted ? '' : o.content || '',
		attachments: deleted ? [] : o.attachments || [],
		type: o.type || 'text',
		encrypted: !!o.encrypted,
		status: o.status,
		createdAt: o.createdAt,
		deleted,
		editedAt: deleted ? null : o.editedAt || null,
		forwarded: !!o.forwarded,
		replyTo: deleted || !o.replyTo ? null : toReplyPreview(replyOriginal),
		reactions: deleted ? [] : (o.reactions || []).map((r) => ({ user: String(r.user), emoji: r.emoji })),
		starred: !!viewer && (o.starredBy || []).some((id) => String(id) === viewer),
	};
};

module.exports = { toMessageDto, toReplyPreview };
