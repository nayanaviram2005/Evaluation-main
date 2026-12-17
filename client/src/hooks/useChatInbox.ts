import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import { e2ee, LOCKED_TEXT } from '~/crypto/service';
import { useE2EE } from '~/hooks/useE2EE';
import type { ChatSettings, ChatSummary, Message, MessageStatus, User } from '~/types';
import { compareChats } from '~/utils/chats';

export const INBOX_KEY = ['chats'];
export const fetchChats = async () => (await api.get('/chats')).data.chats as ChatSummary[];

const isVisible = () => document.visibilityState === 'visible';

/**
 * The chat list: every chat with its last message and unread count, kept up to date by the live socket events.
 * It also answers the other side: a message that arrives is reported "delivered" (my app has it), or "read" when
 * its chat is open on screen right now.
 */
export const useChatInbox = (openChatId?: string) => {
	const { user, updateUser } = useAuth();
	const { socket } = useSocket();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const openRef = useRef(openChatId);
	openRef.current = openChatId;

	const query = useQuery({
		queryKey: INBOX_KEY,
		queryFn: fetchChats,
		enabled: !!user,
		refetchOnWindowFocus: false,
	});

	const update = useCallback(
		(fn: (chats: ChatSummary[]) => ChatSummary[]) => queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev) => fn(prev ?? [])),
		[queryClient]
	);

	/** A chat's unread badge goes away (the chat was opened) */
	const clearUnread = useCallback((chatId: string) => update((chats) => chats.map((c) => (c._id === chatId && c.unreadCount ? { ...c, unreadCount: 0 } : c))), [update]);

	const applyMessage = useCallback(
		(msg: Message, mine: boolean) => {
			const known = (queryClient.getQueryData<ChatSummary[]>(INBOX_KEY) ?? []).some((c) => c._id === msg.chat);
			if (!known) {
				// someone started a new chat with me
				queryClient.invalidateQueries({ queryKey: INBOX_KEY });
				return;
			}
			const looking = openRef.current === msg.chat && isVisible();
			update((chats) =>
				chats
					.map((c) =>
						c._id !== msg.chat
							? c
							: {
									...c,
									lastActivityAt: msg.createdAt,
									lastMessage: { _id: msg._id, content: msg.content, hasAttachments: !!msg.attachments?.length, deleted: msg.deleted, encrypted: msg.encrypted, senderId: msg.sender, status: msg.status, createdAt: msg.createdAt },
									// my own messages, notices ("Ann added Bob") and what I am looking at are not "unread"
									unreadCount: mine || looking || msg.type === 'system' ? c.unreadCount : (c.unreadCount || 0) + 1,
								}
					)
					.sort(compareChats)
			);
		},
		[queryClient, update]
	);

	useSocketEvent<Message>('messageSent', (msg) => applyMessage(msg, true));

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		applyMessage(msg, false);
		if (msg.type === 'system') return;
		const looking = openRef.current === msg.chat && isVisible();
		socket?.emit(looking ? 'messages_read' : 'message_delivered', { chatId: msg.chat, messageIds: [msg._id] });
	});

	// ticks of my last message in a chat changed
	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', ({ chatId, messageIds, status }) =>
		update((chats) =>
			chats.map((c) => (c._id === chatId && c.lastMessage?._id && messageIds.includes(c.lastMessage._id) ? { ...c, lastMessage: { ...c.lastMessage, status } } : c))
		)
	);

	// the last message was edited or deleted for everyone: the preview follows
	useSocketEvent<Message>('messageUpdated', (msg) =>
		update((chats) =>
			chats.map((c) =>
				c._id === msg.chat && c.lastMessage?._id === msg._id
					? { ...c, lastMessage: { ...c.lastMessage, content: msg.content, hasAttachments: !!msg.attachments?.length, deleted: msg.deleted, encrypted: msg.encrypted } }
					: c
			)
		)
	);

	// a message was deleted for me: the last message of that chat may now be a different one
	useSocketEvent<{ chatId: string; messageId: string }>('messageRemoved', ({ chatId, messageId }) => {
		const chat = queryClient.getQueryData<ChatSummary[]>(INBOX_KEY)?.find((c) => c._id === chatId);
		if (chat?.lastMessage?._id === messageId) queryClient.invalidateQueries({ queryKey: INBOX_KEY });
	});

	// someone changed their name / about / picture (or I did, on another of my apps)
	useSocketEvent<Pick<User, '_id' | 'name' | 'about' | 'avatarUrl'>>('userUpdated', (profile) => {
		if (profile._id === user?._id) updateUser(profile);
		update((chats) => chats.map((c) => (c.partner?._id === profile._id ? { ...c, partner: { ...c.partner, ...profile } } : c)));
	});

	// a group changed (name, members, admins): keep my own bits (last message, unread, settings) and take the rest
	useSocketEvent<ChatSummary>('chatUpdated', (chat) => {
		e2ee.forgetPeer(chat._id); // encryption was turned on, or the other person's key changed
		const known = (queryClient.getQueryData<ChatSummary[]>(INBOX_KEY) ?? []).some((c) => c._id === chat._id);
		if (!known) return void queryClient.invalidateQueries({ queryKey: INBOX_KEY }); // I was just added
		update((chats) => chats.map((c) => (c._id === chat._id ? { ...c, ...chat, lastMessage: c.lastMessage, unreadCount: c.unreadCount, settings: c.settings } : c)));
	});

	// I was removed from a group (or left it)
	useSocketEvent<{ chatId: string }>('chatRemoved', ({ chatId }) => {
		update((chats) => chats.filter((c) => c._id !== chatId));
		if (openRef.current === chatId) navigate('/chats', { replace: true });
	});

	// pin / mute / archive changed on one of my apps
	useSocketEvent<ChatSettings & { chatId: string }>('chatSettings', ({ chatId, ...settings }) => update((chats) => chats.map((c) => (c._id === chatId ? { ...c, settings } : c)).sort(compareChats)));

	// the chat on screen has no unread messages
	useEffect(() => {
		if (openChatId) clearUnread(openChatId);
	}, [openChatId, query.data, clearUnread]);

	const sorted = useMemo(() => [...(query.data ?? [])].sort(compareChats), [query.data]);

	// the last message of an end-to-end encrypted chat is ciphertext: show it decrypted (and read it, if it is not yet)
	useE2EE();
	useEffect(() => {
		for (const c of sorted) {
			const last = c.lastMessage;
			if (last?.encrypted && last.content && !last.deleted && user && e2ee.peek(last.content) === undefined) void e2ee.decryptMany(c._id, user._id, [{ content: last.content, sender: last.senderId }]);
		}
	}, [sorted, user]);
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const chats = useMemo(() => sorted.map((c) => (c.lastMessage?.encrypted && c.lastMessage.content ? { ...c, lastMessage: { ...c.lastMessage, content: e2ee.peek(c.lastMessage.content) ?? (e2ee.peek(c.lastMessage.content) === null ? LOCKED_TEXT : '') } } : c)), [sorted, e2ee.version]);

	return { chats, loading: query.isLoading, error: query.error, clearUnread };
};
