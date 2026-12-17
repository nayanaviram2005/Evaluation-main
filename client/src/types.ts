export interface User {
	_id: string;
	name: string;
	email?: string;
	avatarUrl?: string;
	about?: string;
	lastSeenAt?: string | null;
}

export type MessageStatus = 'sending' | 'failed' | 'sent' | 'delivered' | 'read';

export interface Attachment {
	url: string;
	name?: string;
	kind?: 'image' | 'video' | 'audio' | 'file';
	mimetype?: string;
	size?: number;
}

/** The quote shown above a reply */
export interface ReplyPreview {
	_id: string;
	sender: string;
	content: string;
	attachmentKind: Attachment['kind'] | null;
	/** `content` is ciphertext (the app decrypts it for display) */
	encrypted?: boolean;
	/** the original was deleted for everyone */
	deleted: boolean;
}

export interface Reaction {
	user: string;
	emoji: string;
}

export interface Message {
	_id: string;
	chat: string;
	/** the sender's user id */
	sender: string;
	content: string;
	attachments?: Attachment[];
	/** `system`: a notice in a group ("Ann added Bob") */
	type?: 'text' | 'system';
	status: MessageStatus;
	createdAt: string;
	/** deleted for everyone: content and files are gone */
	deleted?: boolean;
	editedAt?: string | null;
	forwarded?: boolean;
	replyTo?: ReplyPreview | null;
	reactions?: Reaction[];
	/** starred by me (stars are personal) */
	starred?: boolean;
	/** `content` is end-to-end encrypted ciphertext on the wire; the app shows it decrypted. Set by the server. */
	encrypted?: boolean;
	/** encrypted, but this device cannot read it */
	locked?: boolean;
}

export interface Partner extends User {
	online?: boolean;
	/** their current public encryption key and its fingerprint ("safety code") */
	publicKey?: { kty: 'EC'; crv: 'P-256'; x: string; y: string } | null;
	keyFingerprint?: string | null;
}

export interface LastMessage {
	_id?: string;
	type?: 'text' | 'system';
	content: string;
	hasAttachments: boolean;
	deleted?: boolean;
	encrypted?: boolean;
	senderId: string;
	status: MessageStatus;
	createdAt: string;
}

/** My own settings for a chat (the other people don't see them) */
export interface ChatSettings {
	pinned: boolean;
	muted: boolean;
	archived: boolean;
}

export interface ChatSummary {
	_id: string;
	isGroup?: boolean;
	/** direct chat: the other person (null in a group) */
	partner: Partner | null;
	/** group chat */
	name?: string;
	members?: Partner[];
	admins?: string[];
	createdBy?: string | null;
	settings?: ChatSettings;
	/** direct chat with end-to-end encryption on: new text messages are encrypted in the browser */
	encrypted?: boolean;
	lastActivityAt: string;
	lastMessage?: LastMessage | null;
	unreadCount?: number;
}
