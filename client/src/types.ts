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
	type?: 'text';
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
}

export interface Partner extends User {
	online?: boolean;
}

export interface LastMessage {
	_id?: string;
	content: string;
	hasAttachments: boolean;
	deleted?: boolean;
	senderId: string;
	status: MessageStatus;
	createdAt: string;
}

export interface ChatSummary {
	_id: string;
	partner: Partner | null;
	lastActivityAt: string;
	lastMessage?: LastMessage | null;
	unreadCount?: number;
}
