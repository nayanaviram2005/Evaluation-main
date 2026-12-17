import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import { e2ee } from '~/crypto/service';
import { useE2EE } from '~/hooks/useE2EE';
import type { ChatSummary, Message, MessageStatus } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { outbox } from '~/utils/outbox';
import { toast } from 'sonner';

type Page = { messages: Message[]; hasMore: boolean; hasNewer: boolean };

const isUnsent = (m: Message) => m.status === 'sending' || m.status === 'failed';

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, typing, paging,
 * and the things you can do to a message (reply, edit, delete, react, star).
 *
 * Sending: the message is shown at once as "sending" with an id made in the browser and put in the outbox (utils/outbox.ts),
 * which keeps it across reloads and sends it, in order, whenever the connection is up. The server saves it with the same
 * id and answers with `messageSent` ("sent"). Offline is not a failure: it just stays "sending". Only a refusal by the
 * server shows "failed", and the retry button sends the same id again (a message id is stored once, so no duplicates).
 *
 * Paging: the list always holds one unbroken run of the history. `hasMore` = older messages exist (scroll up to load them),
 * `hasNewer` = we jumped into the middle and newer ones exist. While `hasNewer`, live messages are NOT appended
 * (that would leave a hole); they arrive with the next "newer" page.
 */
export const useConversation = (chatId: string, chat?: ChatSummary | null) => {
	const { user } = useAuth();
	useE2EE(); // re-render when texts get decrypted
	const encryptedRef = useRef(!!chat?.encrypted);
	encryptedRef.current = !!chat?.encrypted;
	const { socket } = useSocket();
	const [messages, setMessages] = useState<Message[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	// who is typing right now (a group can have several people; the last one to type is shown)
	const [typingFrom, setPartnerTyping] = useState<string | null>(null);
	const [hasMore, setHasMore] = useState(false);
	const [hasNewer, setHasNewer] = useState(false);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	const hasNewerRef = useRef(false);
	hasNewerRef.current = hasNewer;
	const busy = useRef(false); // one page request at a time
	const me = user?._id ?? '';

	// End-to-end encrypted messages arrive as ciphertext: decrypt what is new (the message, or the original quoted in a reply)
	useEffect(() => {
		const items = messages.flatMap((m) => [m.encrypted && m.content ? { content: m.content, sender: m.sender } : null, m.replyTo?.encrypted && m.replyTo.content ? { content: m.replyTo.content, sender: m.replyTo.sender } : null]).filter((i): i is { content: string; sender: string } => !!i && e2ee.peek(i.content) === undefined);
		if (items.length) void e2ee.decryptMany(chatId, me, items);
	}, [messages, chatId, me]);
	// what the screen shows: plaintext where we have it (e2ee.version changes whenever that does)
	// eslint-disable-next-line react-hooks/exhaustive-deps
	const shown = useMemo(() => messages.map((m) => e2ee.view(m)), [messages, e2ee.version]);

	const setStatus = useCallback((id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
		setMessages((prev) => prev.map((m) => (m._id === id && (!onlyIf || onlyIf.includes(m.status)) ? { ...m, status } : m)));
	}, []);

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.status !== 'read').map((m) => m._id);
			if (ids.length && socket && document.visibilityState === 'visible') socket.emit('messages_read', { chatId, messageIds: ids });
		},
		[socket, chatId, me]
	);

	/** Puts a page in place of the whole list (keeping what is still being sent) */
	const showPage = useCallback(
		(page: Page) => {
			setMessages((prev) => mergeMessages(page.messages, prev.filter(isUnsent)));
			setHasMore(page.hasMore);
			setHasNewer(page.hasNewer);
			if (!page.hasNewer) reportRead(page.messages);
		},
		[reportRead]
	);

	// Loads the latest page. Messages still being sent stay in the list.
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		showPage(data);
	}, [chatId, showPage]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setMessages([]);
		setHasMore(false);
		setHasNewer(false);
		setPartnerTyping(null);
		load()
			.then(() => {
				// messages written offline (maybe before a reload) that the server has not confirmed yet
				const waiting: Message[] = outbox.forChat(chatId).map((o) => ({ _id: o.id, chat: chatId, sender: me, content: o.text, status: o.failed ? 'failed' : 'sending', createdAt: o.createdAt }));
				if (!cancelled && waiting.length) setMessages((prev) => mergeMessages(prev, waiting));
			})
			.catch((err) => !cancelled && setError(errorMessage(err, 'Could not load messages')))
			.finally(() => !cancelled && setLoading(false));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chatId, !!socket]);

	// After a lost connection comes back, fetch what was missed meanwhile (not while reading an old part)
	useEffect(() => {
		if (!socket) return;
		const onReconnect = () => !hasNewerRef.current && load().catch(() => {});
		socket.io.on('reconnect', onReconnect);
		return () => {
			socket.io.off('reconnect', onReconnect);
		};
	}, [socket, load]);

	// coming back to this tab: what arrived meanwhile is now read
	useEffect(() => {
		const onVisible = () => reportRead(messagesRef.current);
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}, [reportRead]);

	// ---- Paging ----
	const firstSavedId = () => messagesRef.current.find((m) => !isUnsent(m))?._id;
	const lastSavedId = () => [...messagesRef.current].reverse().find((m) => !isUnsent(m))?._id;

	/** Scrolled to the top: add the page of older messages. Returns true if something was added. */
	const loadOlder = useCallback(async () => {
		const before = firstSavedId();
		if (busy.current || !before) return false;
		busy.current = true;
		setLoadingOlder(true);
		try {
			const { data } = await api.get(`/messages/${chatId}`, { params: { before } });
			setMessages((prev) => mergeMessages(prev, data.messages));
			setHasMore(data.hasMore);
			return data.messages.length > 0;
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load older messages'));
			return false;
		} finally {
			busy.current = false;
			setLoadingOlder(false);
		}
	}, [chatId]);

	/** After a jump into the middle: add the page of newer messages */
	const loadNewer = useCallback(async () => {
		const after = lastSavedId();
		if (busy.current || !after || !hasNewerRef.current) return;
		busy.current = true;
		try {
			const { data } = await api.get(`/messages/${chatId}`, { params: { after } });
			setMessages((prev) => mergeMessages(prev, data.messages));
			setHasNewer(data.hasNewer);
			if (!data.hasNewer) reportRead(data.messages);
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load newer messages'));
		} finally {
			busy.current = false;
		}
	}, [chatId, reportRead]);

	/** Back to the newest messages (after a jump) */
	const showLatest = useCallback(async () => {
		try {
			await load();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load messages'));
		}
	}, [load]);

	/** Makes sure a message is in the list, loading the part of history around it if it is not. false if it is gone. */
	const ensureLoaded = useCallback(
		async (id: string) => {
			if (messagesRef.current.some((m) => m._id === id)) return true;
			try {
				const { data } = await api.get(`/messages/${chatId}`, { params: { around: id } });
				showPage(data);
				return true;
			} catch {
				toast.info('That message is no longer available');
				return false;
			}
		},
		[chatId, showPage]
	);

	// ---- Live events ----
	useSocketEvent<Message>('messageSent', (msg) => {
		if (msg.chat !== chatId) return;
		setMessages((prev) => (hasNewerRef.current && !prev.some((m) => m._id === msg._id) ? prev : mergeMessages(prev, [msg])));
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		if (!hasNewerRef.current) setMessages((prev) => mergeMessages(prev, [msg]));
		setPartnerTyping(null);
	});

	// edited, reacted to, starred or deleted for everyone: replace what we have (only if it is loaded)
	useSocketEvent<Message>('messageUpdated', (msg) => {
		if (msg.chat !== chatId) return;
		setMessages((prev) => (prev.some((m) => m._id === msg._id) ? mergeMessages(prev, [msg]) : prev));
	});

	// deleted for me (maybe on another of my apps)
	useSocketEvent<{ chatId: string; messageId: string }>('messageRemoved', (e) => {
		if (e.chatId === chatId) setMessages((prev) => prev.filter((m) => m._id !== e.messageId));
	});

	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => mergeMessages(prev, prev.filter((m) => e.messageIds.includes(m._id)).map((m) => ({ ...m, status: e.status }))));
	});

	useSocketEvent<{ chatId: string; senderId: string }>('typing', (e) => {
		if (e.chatId !== chatId || e.senderId === me) return;
		setPartnerTyping(e.senderId);
		clearTimeout(typingTimer.current);
		typingTimer.current = setTimeout(() => setPartnerTyping(null), 6000); // in case "stopTyping" never comes
	});
	useSocketEvent<{ chatId: string }>('stopTyping', (e) => e.chatId === chatId && setPartnerTyping(null));
	useEffect(() => () => clearTimeout(typingTimer.current), []);

	// ---- Sending ----
	// the server refused a queued message: show the retry button and say why
	useEffect(
		() =>
			outbox.subscribe((e) => {
				if (messagesRef.current.some((m) => m._id === e.id)) {
					setStatus(e.id, 'failed');
					toast.error(e.error);
				}
			}),
		[setStatus]
	);

	// Files and voice notes: a "Sending…" placeholder shows while they upload, then the real message replaces it
	const [uploads, setUploads] = useState<{ id: string; label: string }[]>([]);

	const sendFiles = useCallback(
		async (files: File[] | Blob, type: string, options: { caption?: string; replyTo?: string } = {}) => {
			const list = Array.isArray(files) ? files : [files];
			if (!list.length) return;
			if (Array.isArray(files) && files.length > 5) return toast.info(`You can only send up to 5 ${type} at a time.`);
			if (hasNewerRef.current) await load();
			const form = new FormData();
			form.append('chatId', chatId);
			if (options.caption?.trim()) {
				// the caption is text: encrypted like a message. (The file itself is NOT encrypted: docs/ENCRYPTION.md)
				if (encryptedRef.current) {
					try {
						form.append('content', await e2ee.encrypt(chatId, options.caption.trim()));
						form.append('encrypted', 'true');
					} catch (err) {
						return void toast.error(errorMessage(err, 'Could not encrypt the caption'));
					}
				} else form.append('content', options.caption.trim());
			}
			if (options.replyTo) form.append('replyTo', options.replyTo);
			if (Array.isArray(files)) files.forEach((f) => form.append('files', f));
			else {
				// A voice note: named after the format the browser recorded, so it plays everywhere
				const mime = (files.type || 'audio/webm').split(';')[0];
				const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
				form.append('files', files, `${type}_${Date.now()}.${ext}`);
			}
			const uploadId = `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			const label = type === 'audio' ? 'voice message' : `${list.length} ${type.toLowerCase().replace(/s$/, '')}${list.length > 1 ? 's' : ''}`;
			setUploads((prev) => [...prev, { id: uploadId, label }]);
			try {
				const { data } = await api.post('/messages/attachments', form, { timeout: 120_000 });
				setMessages((prev) => mergeMessages(prev, [data.message]));
			} catch (err) {
				toast.error(errorMessage(err, `Failed to send ${type}`));
			} finally {
				setUploads((prev) => prev.filter((u) => u.id !== uploadId));
			}
		},
		[chatId, load]
	);

	const send = useCallback(
		async (text: string, replyTo?: string) => {
			const content = text.trim();
			if (!content) return;
			if (hasNewerRef.current) await load(); // the new message goes at the end of the real history
			const id = makeMessageId();
			setMessages((prev) => mergeMessages(prev, [{ _id: id, chat: chatId, sender: me, content, status: 'sending', createdAt: new Date().toISOString() }]));
			outbox.enqueue({ id, chatId, text: content, encrypt: encryptedRef.current || undefined, replyTo, createdAt: new Date().toISOString() });
			clearTimeout(typingTimer.current);
			socket?.emit('stopTyping', { chatId });
		},
		[chatId, me, socket, load]
	);

	const retry = useCallback(
		(id: string) => {
			if (outbox.retry(id)) setStatus(id, 'sending');
		},
		[setStatus]
	);

	// ---- Things you can do to a message ----
	// The server answers with the new state and also sends `messageUpdated` to everyone; merging both is harmless.
	const apply = useCallback((msg: Message) => setMessages((prev) => mergeMessages(prev, [msg])), []);
	const call = useCallback(async <T,>(run: () => Promise<T>, failure: string): Promise<T | null> => {
		try {
			return await run();
		} catch (err) {
			toast.error(errorMessage(err, failure));
			return null;
		}
	}, []);

	const editMessage = useCallback(
		async (id: string, content: string) => {
			let body = content;
			if (messagesRef.current.find((m) => m._id === id)?.encrypted) {
				try {
					body = await e2ee.encrypt(chatId, content.trim());
				} catch (err) {
					toast.error(errorMessage(err, 'Could not encrypt the message'));
					return false;
				}
			}
			const res = await call(() => api.patch(`/messages/${chatId}/${id}`, { content: body }), 'Could not edit the message');
			if (res) apply(res.data.message);
			return !!res;
		},
		[chatId, apply, call]
	);

	const deleteMessage = useCallback(
		async (id: string, scope: 'me' | 'everyone') => {
			const res = await call(() => api.delete(`/messages/${chatId}/${id}`, { params: { scope } }), 'Could not delete the message');
			if (res && scope === 'me') setMessages((prev) => prev.filter((m) => m._id !== id));
			if (res && scope === 'everyone') setMessages((prev) => prev.map((m) => (m._id === id ? { ...m, deleted: true, content: '', attachments: [], reactions: [], starred: false } : m)));
			return !!res;
		},
		[chatId, call]
	);

	const react = useCallback(
		async (id: string, emoji: string | null) => {
			const res = await call(() => api.put(`/messages/${chatId}/${id}/reaction`, { emoji }), 'Could not react');
			if (res) apply(res.data.message);
		},
		[chatId, apply, call]
	);

	const star = useCallback(
		async (id: string, starred: boolean) => {
			const res = await call(() => api.put(`/messages/${chatId}/${id}/star`, { starred }), 'Could not star the message');
			if (res) apply(res.data.message);
		},
		[chatId, apply, call]
	);

	// "typing…" for the partner: sent at most every 2.5 s while I type, and "stopTyping" 2 s after the last key
	const lastTypingSent = useRef(0);
	const stopTimer = useRef<ReturnType<typeof setTimeout>>();
	const notifyTyping = useCallback(() => {
		const now = Date.now();
		if (now - lastTypingSent.current > 2500) {
			lastTypingSent.current = now;
			socket?.emit('typing', { chatId });
		}
		clearTimeout(stopTimer.current);
		stopTimer.current = setTimeout(() => {
			lastTypingSent.current = 0;
			socket?.emit('stopTyping', { chatId });
		}, 2000);
	}, [socket, chatId]);
	useEffect(() => () => clearTimeout(stopTimer.current), [chatId]);

	return {
		messages: shown,
		uploads,
		loading,
		error,
		partnerTyping: typingFrom !== null,
		typingFrom,
		hasMore,
		hasNewer,
		loadingOlder,
		send,
		sendFiles,
		retry,
		notifyTyping,
		loadOlder,
		loadNewer,
		showLatest,
		ensureLoaded,
		editMessage,
		deleteMessage,
		react,
		star,
	};
};
