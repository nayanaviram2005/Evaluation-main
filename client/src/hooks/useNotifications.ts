import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '~/context/AuthContext';
import { useSocketEvent } from '~/context/SocketContext';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { e2ee } from '~/crypto/service';
import type { ChatSummary, Message } from '~/types';
import { chatTitle, personName, settingsOf, unreadForTitle } from '~/utils/chats';
import { previewOf } from '~/utils/messages';

/**
 * - The tab title shows how many messages wait: "(3) Vedaz Chat" (muted chats don't count).
 * - A browser notification for a message that arrives while the tab is hidden, or for a chat other than the one on screen.
 *   Never for the chat you are looking at, never for muted chats, never for group notices. Clicking one opens that chat.
 */
export const useNotifications = (chats: ChatSummary[], openChatId: string | undefined, title: string) => {
	const { user } = useAuth();
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const unread = unreadForTitle(chats);
	useEffect(() => {
		document.title = unread ? `(${unread > 99 ? '99+' : unread}) ${title}` : title;
	}, [unread, title]);

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || msg.type === 'system') return;
		const looking = openChatId === msg.chat && document.visibilityState === 'visible';
		if (looking) return;
		const chat = queryClient.getQueryData<ChatSummary[]>(INBOX_KEY)?.find((c) => c._id === msg.chat);
		if (!chat || settingsOf(chat).muted) return;
		const sender = chat.isGroup ? `${personName(chat, msg.sender, user?._id ?? '')}: ` : '';
		void (async () => {
			// an encrypted message is decrypted here, in the browser: the text never leaves the device
			const text = msg.encrypted ? await e2ee.textOf(msg.chat, user?._id ?? '', msg) : msg.content;
			const note = new Notification(chatTitle(chat), { body: sender + previewOf(text, !!msg.attachments?.length, msg.deleted), tag: msg.chat, icon: '/assets/person.jpg' });
			note.onclick = () => {
				window.focus();
				navigate(`/chats/${msg.chat}`);
				note.close();
			};
		})();
	});
};
