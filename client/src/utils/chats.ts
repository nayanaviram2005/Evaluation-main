import type { ChatSettings, ChatSummary } from '~/types';

export const NO_SETTINGS: ChatSettings = { pinned: false, muted: false, archived: false };

export const settingsOf = (chat: ChatSummary): ChatSettings => chat.settings ?? NO_SETTINGS;

/** The name shown for a chat: the group's name, or the other person's */
export const chatTitle = (chat: ChatSummary) => (chat.isGroup ? chat.name || 'Group' : chat.partner?.name || 'Deleted user');

export const chatAvatar = (chat: ChatSummary) => (chat.isGroup ? undefined : chat.partner?.avatarUrl);

/** Name of a person in a chat (for quotes, group bubbles and typing). "You" for myself. */
export const personName = (chat: ChatSummary, userId: string, myId: string) => {
	if (userId === myId) return 'You';
	if (chat.isGroup) return chat.members?.find((m) => m._id === userId)?.name || 'Someone';
	return chat.partner?.name || 'Them';
};

const byLatest = (a: ChatSummary, b: ChatSummary) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();

/** Pinned chats first, then the rest, each by newest activity */
export const compareChats = (a: ChatSummary, b: ChatSummary) => Number(settingsOf(b).pinned) - Number(settingsOf(a).pinned) || byLatest(a, b);

/** Unread messages that should count in the tab title: not from muted chats */
export const unreadForTitle = (chats: ChatSummary[]) => chats.reduce((n, c) => (settingsOf(c).muted ? n : n + (c.unreadCount || 0)), 0);
