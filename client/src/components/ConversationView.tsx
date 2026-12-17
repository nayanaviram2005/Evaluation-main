import { ArrowDown, CornerUpLeft, Info, Loader2, LoaderCircle, Lock, Pencil, Search, ShieldCheck, Smile, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MdArrowBack, MdAttachFile, MdDelete, MdFileCopy, MdImage, MdMic, MdPause, MdSend, MdVideocam } from 'react-icons/md';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Skeleton } from '~/components/ui/skeleton';
import { ChatComposer, composerActionClass, composerIconClass } from '~/components/chat-composer';
import { ChatSearchBar } from '~/components/ChatSearchBar';
import { ConfirmDialog } from '~/components/ConfirmDialog';
import { EmojiPicker } from '~/components/EmojiPicker';
import { EncryptionDialog } from '~/components/EncryptionDialog';
import { ForwardDialog } from '~/components/ForwardDialog';
import { GroupInfoDialog } from '~/components/GroupInfoDialog';
import { ImagePreviewDialog } from '~/components/ImagePreviewDialog';
import { MessageBubble, type BubbleActions } from '~/components/MessageBubble';
import RenderAttachment from '~/components/RenderAttachment';
import { useAuth } from '~/context/AuthContext';
import { useSocket } from '~/context/SocketContext';
import { useConversation } from '~/hooks/useConversation';
import { fileUrl } from '~/lib/api';
import type { ChatSummary, Message } from '~/types';
import { chatAvatar, chatTitle, personName } from '~/utils/chats';
import { formatLastSeen } from '~/utils/format';

const MAX_STAGED = 5;
const personPic = '/assets/person.jpg';

/** One open chat: header, messages, typing bar, and the message box with attachments and voice notes */
export const ConversationView = ({ chat }: { chat: ChatSummary }) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const { onlineUsers, lastSeen, connected } = useSocket();
	const [searchParams, setSearchParams] = useSearchParams();
	const {
		messages,
		uploads,
		loading,
		error,
		partnerTyping,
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
	} = useConversation(chat._id, chat);
	const bottomRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const messageInputRef = useRef<HTMLTextAreaElement>(null);
	const imageRef = useRef<HTMLInputElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const videoRef = useRef<HTMLInputElement>(null);
	const [newMessage, setNewMessage] = useState('');
	const partner = chat.partner;
	const isGroup = !!chat.isGroup;
	const myId = user?._id ?? '';
	const nameOf = (id: string) => personName(chat, id, myId);
	const online = !!partner && (onlineUsers.has(partner._id) || !!partner.online);
	const seenAt = partner ? lastSeen[partner._id] ?? partner.lastSeenAt : null;
	const typingName = isGroup && typingFrom ? nameOf(typingFrom) : partner?.name || 'User';
	const [showGroupInfo, setShowGroupInfo] = useState(false);
	const [showEncryption, setShowEncryption] = useState(false);
	// a group you were removed from has no chat any more; until the list drops it, nobody can write
	const canWrite = isGroup ? !!chat.members?.some((m) => m._id === myId) : !!partner;

	// What the composer is doing besides writing a new message: answering one, or editing one of mine
	const [replyTo, setReplyTo] = useState<Message | null>(null);
	const [editing, setEditing] = useState<Message | null>(null);
	const [deleting, setDeleting] = useState<{ message: Message; scope: 'me' | 'everyone' } | null>(null);
	const [forwarding, setForwarding] = useState<Message | null>(null);
	const [searchOpen, setSearchOpen] = useState(false);
	const [search, setSearch] = useState<{ query: string; currentId: string | null }>({ query: '', currentId: null });
	const [emojiOpen, setEmojiOpen] = useState(false);
	const emojiButtonRef = useRef<HTMLButtonElement>(null);
	const [previewImages, setPreviewImages] = useState<File[]>([]);

	// ---- Scrolling: older pages, jumps, "new messages" button ----
	const anchorRef = useRef<{ height: number; top: number; firstId?: string } | null>(null);
	const lastIdRef = useRef<string>();
	const [unseen, setUnseen] = useState(0);
	const [atBottom, setAtBottom] = useState(true);
	const [pendingJump, setPendingJump] = useState<string | null>(null);
	const [flashId, setFlashId] = useState<string | null>(null);

	useLayoutEffect(() => {
		const el = bottomRef.current;
		if (!el) return;
		// Older messages were added above: keep what the reader was looking at where it was
		if (anchorRef.current && messages[0]?._id !== anchorRef.current.firstId) {
			el.scrollTop = el.scrollHeight - anchorRef.current.height + anchorRef.current.top;
			anchorRef.current = null;
			return;
		}
		const last = messages[messages.length - 1];
		const lastChanged = last?._id !== lastIdRef.current;
		const previousIndex = messages.findIndex((m) => m._id === lastIdRef.current);
		lastIdRef.current = last?._id;
		if (pendingJump) return; // a jump is about to put a message in the middle of the screen
		// Follow new messages, unless the reader scrolled up. Their own new message always scrolls down.
		if (stickToBottom.current || (lastChanged && last?.sender === user?._id && !hasNewer)) {
			el.scrollTop = el.scrollHeight;
			return;
		}
		// The reader is higher up: count the partner's new messages for the button
		if (lastChanged && previousIndex >= 0) {
			const fresh = messages.slice(previousIndex + 1).filter((m) => m.sender !== user?._id).length;
			if (fresh) setUnseen((n) => n + fresh);
		}
	}, [messages, uploads, partnerTyping, loading, user?._id, hasNewer, pendingJump]);

	// A page that does not fill the screen has no scrollbar to scroll: fetch the next older page by itself
	useEffect(() => {
		const el = bottomRef.current;
		if (!loading && !loadingOlder && hasMore && el && el.scrollHeight <= el.clientHeight + 40) {
			anchorRef.current = { height: el.scrollHeight, top: el.scrollTop, firstId: messages[0]?._id };
			loadOlder();
		}
	}, [loading, loadingOlder, hasMore, messages, loadOlder]);

	// Show a message: load the part of the history around it if needed, scroll to it and light it up for a moment
	const jumpTo = useCallback(
		async (id: string) => {
			stickToBottom.current = false;
			if (await ensureLoaded(id)) setPendingJump(id);
		},
		[ensureLoaded]
	);
	useEffect(() => {
		if (!pendingJump) return;
		const node = document.getElementById(`msg-${pendingJump}`);
		if (!node) return;
		node.scrollIntoView({ block: 'center' });
		setFlashId(pendingJump);
		setPendingJump(null);
		const timer = setTimeout(() => setFlashId(null), 1800);
		return () => clearTimeout(timer);
	}, [pendingJump, messages]);

	// Opened from the starred list: /chats/:id?jump=<message id>
	const jumpParam = searchParams.get('jump');
	useEffect(() => {
		if (!jumpParam || loading) return;
		jumpTo(jumpParam);
		setSearchParams({}, { replace: true });
	}, [jumpParam, loading, jumpTo, setSearchParams]);

	const scrollToBottom = async () => {
		if (hasNewer) await showLatest();
		stickToBottom.current = true;
		setUnseen(0);
		requestAnimationFrame(() => {
			const el = bottomRef.current;
			if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
		});
	};

	const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
		const el = e.currentTarget;
		const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
		stickToBottom.current = fromBottom < 120 && !hasNewer;
		setAtBottom(fromBottom < 120);
		if (fromBottom < 120 && !hasNewer) setUnseen(0);
		if (el.scrollTop < 100 && hasMore && !loadingOlder) {
			anchorRef.current = { height: el.scrollHeight, top: el.scrollTop, firstId: messages[0]?._id };
			loadOlder().then((added) => !added && (anchorRef.current = null));
		}
		if (hasNewer && fromBottom < 300) loadNewer();
	};

	// ---- Voice notes ----
	// Recorded in the browser's own format (WebM in Chrome, MP4 in Safari) and named so, so it plays everywhere.
	const [recording, setRecording] = useState(false);
	const [recordingPaused, setRecordingPaused] = useState(false);
	const [recordingSeconds, setRecordingSeconds] = useState(0);
	const [audioUrl, setAudioUrl] = useState<string | null>(null);
	const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
	const [isOpen, setIsOpen] = useState(false);
	const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const recordedChunksRef = useRef<Blob[]>([]);
	const sendWhenStoppedRef = useRef(false);
	const mediaStreamRef = useRef<MediaStream | null>(null);
	// The recorder lives in a ref as well, so a quick release can stop it before React has re-rendered
	const recorderRef = useRef<MediaRecorder | null>(null);
	// Press-and-hold on touch: holding is true while the finger is down on the mic button
	const [holding, setHolding] = useState(false);
	const [holdCancel, setHoldCancel] = useState(false);
	const holdRef = useRef<{ x: number; at: number; cancel: boolean; started: Promise<boolean> } | null>(null);
	const ignoreClickRef = useRef(false);
	const onOpen = () => setIsOpen(true);
	const onClose = () => setIsOpen(false);

	const releaseMicrophone = () => {
		mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
		mediaStreamRef.current = null;
	};

	const startRecording = async (): Promise<boolean> => {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			mediaStreamRef.current = stream;
			const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
			const mimeType = preferred.find((type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(type));
			const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
			recordedChunksRef.current = [];
			sendWhenStoppedRef.current = false;
			recorder.ondataavailable = (e) => {
				if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
			};
			recorder.onstop = () => {
				releaseMicrophone();
				const type = (recorder.mimeType || 'audio/webm').split(';')[0];
				const blob = new Blob(recordedChunksRef.current, { type });
				recordedChunksRef.current = [];
				if (blob.size === 0) return;
				if (sendWhenStoppedRef.current) {
					sendWhenStoppedRef.current = false;
					sendFiles(blob, 'audio');
					return;
				}
				setAudioBlob(blob);
				setAudioUrl(URL.createObjectURL(blob));
				onOpen();
			};
			recorderRef.current = recorder;
			recorder.start();
			setRecording(true);
			setRecordingSeconds(0);
			recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
			return true;
		} catch (error) {
			console.error('Error accessing microphone:', error);
			releaseMicrophone();
			setRecording(false);
			toast.error('Error accessing microphone');
			return false;
		}
	};

	// ---- Hold the mic to record, release to send, slide left to cancel (touch and pen; a mouse keeps click-to-start) ----
	const CANCEL_DISTANCE = 80;
	const TAP_MS = 400;

	const onMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
		if (e.pointerType === 'mouse' || e.button !== 0) return;
		ignoreClickRef.current = true;
		e.currentTarget.setPointerCapture?.(e.pointerId);
		holdRef.current = { x: e.clientX, at: Date.now(), cancel: false, started: startRecording() };
		setHolding(true);
		setHoldCancel(false);
	};

	const onMicPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
		const hold = holdRef.current;
		if (!hold) return;
		hold.cancel = e.clientX - hold.x < -CANCEL_DISTANCE;
		setHoldCancel(hold.cancel);
	};

	const endHold = (cancelled: boolean) => {
		const hold = holdRef.current;
		if (!hold) return;
		holdRef.current = null;
		setHolding(false);
		setHoldCancel(false);
		const shortTap = Date.now() - hold.at < TAP_MS;
		void hold.started.then((ok) => {
			if (!ok) return;
			// A quick tap leaves the recording running in the usual tap mode (Send / Discard buttons)
			if (shortTap && !cancelled && !hold.cancel) return;
			if (cancelled || hold.cancel) cancelRecording();
			else stopRecording(true);
		});
		// the click the browser fires after a touch must not start a second recording
		setTimeout(() => {
			ignoreClickRef.current = false;
		}, 400);
	};

	const onMicClick = () => {
		if (ignoreClickRef.current) return;
		void startRecording();
	};

	const startRecordingTimer = () => {
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
	};

	const togglePauseRecording = () => {
		const mediaRecorder = recorderRef.current;
		if (!mediaRecorder) return;
		if (mediaRecorder.state === 'recording') {
			mediaRecorder.pause();
			if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
			setRecordingPaused(true);
		} else if (mediaRecorder.state === 'paused') {
			mediaRecorder.resume();
			startRecordingTimer();
			setRecordingPaused(false);
		}
	};

	// Stops recording. send: send it straight away (the Send button while recording), else show the preview
	const stopRecording = (sendNow = false) => {
		setRecordingPaused(false);
		sendWhenStoppedRef.current = sendNow;
		const mediaRecorder = recorderRef.current;
		recorderRef.current = null;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
		else releaseMicrophone();
		setRecording(false);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
	};

	// Discard the recording (while recording, or from the preview)
	const cancelRecording = () => {
		recordedChunksRef.current = [];
		sendWhenStoppedRef.current = false;
		const mediaRecorder = recorderRef.current;
		recorderRef.current = null;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') {
			mediaRecorder.onstop = () => releaseMicrophone();
			mediaRecorder.stop();
		} else {
			releaseMicrophone();
		}
		setAudioUrl(null);
		setAudioBlob(null);
		setRecording(false);
		setRecordingPaused(false);
		setRecordingSeconds(0);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		onClose();
	};

	const sendAudioMessage = () => {
		if (!audioBlob) return;
		onClose();
		sendFiles(audioBlob, 'audio');
		setAudioUrl(null);
	};

	// Stop the microphone if the page closes mid-recording
	useEffect(() => () => releaseMicrophone(), []);

	// ---- Files: picked from the menu (sent at once) or pasted (staged until Send) ----
	const [stagedFiles, setStagedFiles] = useState<{ id: string; file: File; preview: string | null }[]>([]);

	const fileChangeHandler = (e: React.ChangeEvent<HTMLInputElement>, key: string) => {
		const files = e.target?.files ? Array.from(e.target.files) : [];
		e.target.value = '';
		if (key === 'Images') return setPreviewImages((prev) => [...prev, ...files].slice(0, MAX_STAGED));
		sendFiles(files, key, { replyTo: takeReply() });
	};

	const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
		const files = Array.from(e.clipboardData?.files || []);
		if (files.length === 0) return;
		e.preventDefault();
		const room = Math.max(0, MAX_STAGED - stagedFiles.length);
		if (files.length > room) toast.info(`You can send up to ${MAX_STAGED} files at a time.`);
		const added = files.slice(0, room).map((file) => ({
			id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
			file,
			preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
		}));
		if (added.length) setStagedFiles((prev) => [...prev, ...added]);
		messageInputRef.current?.focus();
	};

	const removeStagedFile = (id: string) => {
		const gone = stagedFiles.find((f) => f.id === id);
		if (gone?.preview) URL.revokeObjectURL(gone.preview);
		setStagedFiles((prev) => prev.filter((f) => f.id !== id));
	};

	const sendStagedFiles = (replyId?: string) => {
		if (stagedFiles.length === 0) return;
		const files = stagedFiles.map((f) => f.file);
		stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
		setStagedFiles([]);
		const images = files.filter((f) => f.type.startsWith('image/'));
		const videos = files.filter((f) => f.type.startsWith('video/'));
		const others = files.filter((f) => !f.type.startsWith('image/') && !f.type.startsWith('video/'));
		// only the first message quotes the reply
		let quoted = replyId;
		const quote = () => {
			const id = quoted;
			quoted = undefined;
			return { replyTo: id };
		};
		if (images.length) sendFiles(images, 'Images', quote());
		if (videos.length) sendFiles(videos, 'Videos', quote());
		if (others.length) sendFiles(others, 'Files', quote());
	};

	// The reply bar is used up by whatever is sent next
	const takeReply = () => {
		const id = replyTo?._id;
		setReplyTo(null);
		return id;
	};

	const cancelEdit = () => {
		setEditing(null);
		setNewMessage('');
	};

	const handleEnterSend = async () => {
		if (editing) {
			const text = newMessage.trim();
			if (!text) return;
			if (text !== editing.content && !(await editMessage(editing._id, text))) return;
			return cancelEdit();
		}
		const replyId = takeReply();
		sendStagedFiles(replyId);
		if (newMessage.trim()) {
			send(newMessage, stagedFiles.length ? undefined : replyId);
			setNewMessage('');
			messageInputRef.current?.focus();
		}
	};

	const insertEmoji = (emoji: string) => {
		const el = messageInputRef.current;
		const start = el?.selectionStart ?? newMessage.length;
		const end = el?.selectionEnd ?? start;
		setNewMessage(newMessage.slice(0, start) + emoji + newMessage.slice(end));
		notifyTyping();
		// put the cursor right after the emoji, once React has updated the text
		requestAnimationFrame(() => {
			el?.focus();
			el?.setSelectionRange(start + emoji.length, start + emoji.length);
		});
	};

	const actions: BubbleActions = {
		onReply: (m) => {
			setEditing(null);
			setReplyTo(m);
			messageInputRef.current?.focus();
		},
		onEdit: (m) => {
			setReplyTo(null);
			setEditing(m);
			setNewMessage(m.content);
			messageInputRef.current?.focus();
		},
		onDelete: (m, scope) => setDeleting({ message: m, scope }),
		onReact: (m, emoji) => react(m._id, emoji),
		onStar: (m, starred) => star(m._id, starred),
		onForward: setForwarding,
		onRetry: retry,
		onJump: jumpTo,
	};

	return (
		<div className='flex h-[100dvh] min-h-0 w-full flex-col overflow-hidden bg-gray-50 md:h-full'>
			{/* Header */}
			<div className='sticky top-0 z-20 flex flex-shrink-0 items-center justify-between border-b bg-white px-4 py-3 shadow-sm'>
				<div className='flex min-w-0 flex-1 items-center gap-3'>
					<Button variant='ghost' size='icon' className='-ml-2 text-gray-600 md:hidden' aria-label='Back to chats' onClick={() => navigate('/chats')}>
						<MdArrowBack size={24} />
					</Button>
					<div className='flex min-w-0 flex-1 items-center gap-3 text-left'>
						<img
							className='h-10 w-10 flex-shrink-0 rounded-full object-cover'
							src={chatAvatar(chat) ? fileUrl(chatAvatar(chat)!) : personPic}
							onError={(e) => {
								e.currentTarget.src = personPic;
							}}
							alt='profile'
						/>
						<div className='flex min-w-0 flex-1 flex-col'>
							<span className='flex items-center gap-1 truncate font-semibold text-gray-900'>
								{chatTitle(chat)}
								{chat.encrypted && <Lock size={13} className='flex-shrink-0 text-[#641368]' aria-label='End-to-end encrypted' />}
							</span>
							<span className='h-4 truncate text-xs text-gray-500'>{partnerTyping ? (
									<span className='font-medium text-green-600'>{isGroup ? `${typingName} is typing…` : 'typing…'}</span>
								) : isGroup ? (
									<span>{chat.members?.map((m) => (m._id === myId ? 'You' : m.name)).join(', ')}</span>
								) : online ? (
									'Online'
								) : (
									formatLastSeen(seenAt)
								)}</span>
						</div>
					</div>
				</div>
				{isGroup && (
					<Button variant='ghost' size='icon' className='text-gray-600' aria-label='Group info' title='Group info' onClick={() => setShowGroupInfo(true)}>
						<Info size={20} />
					</Button>
				)}
				{!isGroup && (
					<Button variant='ghost' size='icon' className={chat.encrypted ? 'text-[#641368]' : 'text-gray-600'} aria-label='Encryption' title={chat.encrypted ? 'End-to-end encrypted' : 'Encryption'} onClick={() => setShowEncryption(true)}>
						<ShieldCheck size={20} />
					</Button>
				)}
				<Button variant='ghost' size='icon' className='text-gray-600' aria-label='Search in this chat' title='Search in this chat' onClick={() => setSearchOpen((v) => !v)}>
					<Search size={20} />
				</Button>
			</div>
			{searchOpen && chat.encrypted && <p className='bg-amber-50 px-4 py-1 text-xs text-amber-800'>Encrypted messages can’t be searched by the server. Search finds only messages from before encryption was turned on.</p>}
			{searchOpen && (
				<ChatSearchBar
					chatId={chat._id}
					onJump={jumpTo}
					onChange={setSearch}
					onClose={() => {
						setSearchOpen(false);
						setSearch({ query: '', currentId: null });
					}}
				/>
			)}

			<div className='relative flex min-h-0 flex-1 flex-col'>
			<div
				className='min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden bg-gray-50 p-4'
				ref={bottomRef}
				onScroll={handleScroll}
				style={{ scrollbarWidth: 'thin', scrollbarColor: '#641368 #f3e8ff' }}
			>
				<style
					dangerouslySetInnerHTML={{
						__html: `
            div::-webkit-scrollbar {
                width: 6px;
            }
            div::-webkit-scrollbar-track {
                background: #f3e8ff;
            }
            div::-webkit-scrollbar-thumb {
                background: #641368;
                border-radius: 10px;
            }
            div::-webkit-scrollbar-thumb:hover {
                background: #7a1a7e;
            }
          `,
					}}
				/>
				{!loading ? (
					<>
						{loadingOlder && (
							<div className='flex justify-center' role='status' aria-label='Loading older messages'>
								<Loader2 className='animate-spin text-purple-500' />
							</div>
						)}
						{error && <p className='mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm text-red-600 shadow-sm'>{error}</p>}
						{!error && messages.length === 0 && uploads.length === 0 && (
							<div className='flex justify-center'>
								<p className='rounded-lg bg-white px-4 py-2 text-sm text-gray-500 shadow-sm'>No messages yet. Say hello 👋</p>
							</div>
						)}
						{messages.map((msg, msgIndex, list) => {
							const isUserMessage = msg.sender === user?._id;
							const prevMsg = msgIndex > 0 ? list[msgIndex - 1] : null;
							// in a group, bubbles of different people are different "runs"
							const continuesGroup = !!prevMsg && prevMsg.type !== 'system' && (isGroup ? prevMsg.sender === msg.sender : (prevMsg.sender === user?._id) === isUserMessage);
							if (msg.type === 'system')
								return (
									<div key={msg._id} id={`msg-${msg._id}`} className='flex justify-center'>
										<p className='max-w-[90%] rounded-full bg-white px-3 py-1 text-center text-xs text-gray-500 shadow-sm'>{msg.content}</p>
									</div>
								);
							return (
								<MessageBubble
									key={msg._id}
									msg={msg}
									mine={isUserMessage}
									myId={user?._id ?? ''}
									showTail={!continuesGroup}
									actions={actions}
									nameOf={nameOf}
									senderName={isGroup && !isUserMessage && !continuesGroup ? nameOf(msg.sender) : undefined}
									highlight={search.query}
									current={search.currentId === msg._id}
									flash={flashId === msg._id}
								/>
							);
						})}
						{uploads.map((u) => (
							<div className='flex justify-end' key={u.id}>
								<div className='flex items-center gap-2 rounded-xl border border-[#FFE1FE] bg-[#FFE1FE]/70 px-4 py-3 text-sm text-gray-700 shadow-sm'>
									<LoaderCircle className='h-4 w-4 animate-spin text-[#641368]' />
									<span>Sending {u.label}…</span>
								</div>
							</div>
						))}
					</>
				) : (
					<div className='flex flex-col items-center space-y-4'>
						{Array.from({ length: 4 }).map((_, index) => (
							<div key={index} className={`flex w-full ${index % 2 === 0 ? 'justify-end' : 'justify-start'}`}>
								<Skeleton className={`h-16 w-[70%] rounded-xl ${index % 2 === 0 ? 'bg-orange-100' : 'bg-gray-100'}`} />
							</div>
						))}
					</div>
				)}
			</div>
			{(!atBottom || hasNewer) && (
				<button
					type='button'
					onClick={scrollToBottom}
					aria-label={unseen ? `${unseen} new message${unseen > 1 ? 's' : ''}, scroll to the bottom` : hasNewer ? 'Jump to the latest messages' : 'Scroll to the bottom'}
					className='absolute bottom-4 right-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 shadow-lg hover:bg-gray-50'
				>
					<ArrowDown size={20} />
					{unseen > 0 && <span className='absolute -right-1 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#641368] px-1 text-[11px] font-bold text-white'>{unseen > 99 ? '99+' : unseen}</span>}
				</button>
			)}
			</div>

			{!connected && (
				<p className='flex items-center justify-center gap-2 bg-amber-50 px-3 py-1.5 text-xs text-amber-800' role='status'>
					<WifiOff size={14} /> You are offline. Messages you write are kept and sent when the connection is back.
				</p>
			)}

			{/* Typing indicator bar, just above the input */}
			{partnerTyping && (
				<div className='bg-transparent px-3 py-1.5 sm:px-4'>
					<div className='flex w-full items-center justify-start'>
						<div className='flex items-center gap-2 rounded-full border border-purple-200 bg-white/90 px-3.5 py-1.5 shadow-sm backdrop-blur-sm'>
							<span className='text-xs font-medium text-purple-700'>{typingName} is typing</span>
							<div className='flex items-center gap-1'>
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '0ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '150ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '300ms' }} />
							</div>
						</div>
					</div>
				</div>
			)}

			{/* Message Input */}
			<div className='sticky bottom-0 z-10 border-t border-purple-100/80 bg-white/95 px-2 pt-2 backdrop-blur sm:px-4' style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
				<input type='file' multiple accept='image/png, image/jpeg, image/jpg, image/gif' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Images')} ref={imageRef} />
				<input type='file' multiple accept='.pdf,.doc,.docx' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Files')} ref={fileRef} />
				<input type='file' multiple accept='video/*' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Videos')} ref={videoRef} />
				{(replyTo || editing) && (
					<div className='mb-2 flex items-center gap-2 rounded-xl border-l-4 border-purple-500 bg-purple-50 px-3 py-2 text-sm'>
						{editing ? <Pencil size={16} className='shrink-0 text-purple-700' /> : <CornerUpLeft size={16} className='shrink-0 text-purple-700' />}
						<div className='min-w-0 flex-1'>
							<p className='text-xs font-semibold text-purple-700'>{editing ? 'Editing message' : `Replying to ${replyTo?.sender === user?._id ? 'yourself' : nameOf(replyTo?.sender ?? '')}`}</p>
							<p className='truncate text-gray-600'>{editing ? editing.content : replyTo?.content || (replyTo?.attachments?.length ? '📎 Attachment' : '')}</p>
						</div>
						<button type='button' aria-label={editing ? 'Cancel editing' : 'Cancel reply'} onClick={() => (editing ? cancelEdit() : setReplyTo(null))} className='rounded-full p-1 text-gray-500 hover:bg-purple-100'>
							<X size={16} />
						</button>
					</div>
				)}
				{stagedFiles.length > 0 && (
					<div className='mb-2 flex gap-2 overflow-x-auto px-1 pb-1'>
						{stagedFiles.map(({ id, file, preview }) => (
							<div key={id} className='relative flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-purple-100 bg-purple-50'>
								{preview ? (
									<img src={preview} alt={file.name || 'Pasted image'} className='h-full w-full object-cover' />
								) : (
									<span className='line-clamp-3 break-all px-1.5 text-center text-[10px] text-gray-700'>{file.name || 'File'}</span>
								)}
								<button type='button' aria-label='Remove' onClick={() => removeStagedFile(id)} className='absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80'>
									×
								</button>
							</div>
						))}
					</div>
				)}
				{emojiOpen && (
					<div className='absolute bottom-full left-2 z-30 mb-2 sm:left-4'>
						<EmojiPicker anchorRef={emojiButtonRef} onClose={() => setEmojiOpen(false)} onPick={insertEmoji} />
					</div>
				)}
				<ChatComposer
					textareaRef={messageInputRef}
					placeholder='Type a message'
					disabled={!canWrite}
					value={newMessage}
					onChange={(e) => {
						setNewMessage(e.target.value);
						if (e.target.value.trim()) notifyTyping();
					}}
					onSend={handleEnterSend}
					onPaste={handlePaste}
					onKeyDown={(e) => {
						if (e.key === 'Escape') {
							if (editing) cancelEdit();
							else if (replyTo) setReplyTo(null);
						}
					}}
					leading={
						<>
							<Button ref={emojiButtonRef} variant='ghost' size='icon' type='button' aria-label='Emoji' aria-expanded={emojiOpen} title='Emoji' onClick={() => setEmojiOpen((v) => !v)} className={composerIconClass}>
								<Smile />
							</Button>
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant='ghost' size='icon' type='button' aria-label='Attach a file' title='Attach a file' className={composerIconClass}>
										<MdAttachFile />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent side='top' align='start' className='w-44 rounded-xl border-gray-200 p-1.5 shadow-lg'>
									<DropdownMenuItem onSelect={() => setTimeout(() => imageRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdImage size={18} className='text-purple-600' />
										Photo
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setTimeout(() => videoRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdVideocam size={18} className='text-purple-600' />
										Video
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setTimeout(() => fileRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdFileCopy size={18} className='text-purple-600' />
										Document
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
							{recording && holding && (
								<span className={`ml-1 flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${holdCancel ? 'bg-red-600 text-white' : 'bg-red-50 text-red-600'}`}>
									<span className='h-1.5 w-1.5 animate-pulse rounded-full bg-red-500' />
									{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
									<span className='font-normal'>{holdCancel ? 'Release to cancel' : '\u2039 Slide to cancel'}</span>
								</span>
							)}
							{recording && !holding && (
								<>
									<Button variant='ghost' size='icon' type='button' aria-label='Discard recording' title='Discard recording' onClick={cancelRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										<MdDelete />
									</Button>
									<span className='ml-1 flex shrink-0 items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-red-600'>
										<span className={`h-1.5 w-1.5 rounded-full bg-red-500 ${recordingPaused ? '' : 'animate-pulse'}`} />
										{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
									</span>
									<Button variant='ghost' size='icon' type='button' aria-label={recordingPaused ? 'Resume recording' : 'Pause recording'} title={recordingPaused ? 'Resume recording' : 'Pause recording'} onClick={togglePauseRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										{recordingPaused ? <MdMic /> : <MdPause />}
									</Button>
								</>
							)}
						</>
					}
					action={
						recording && !holding ? (
							<Button type='button' aria-label='Send voice message' title='Send voice message' onClick={() => stopRecording(true)} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : newMessage.trim() || stagedFiles.length > 0 ? (
							<Button type='button' aria-label='Send message' title='Send message' onClick={handleEnterSend} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : (
							<Button type='button' aria-label='Record voice message' title='Record voice message' onClick={onMicClick} onPointerDown={onMicPointerDown} onPointerMove={onMicPointerMove} onPointerUp={() => endHold(false)} onPointerCancel={() => endHold(true)} onContextMenu={(e) => e.preventDefault()} className={`touch-none select-none ${composerActionClass} sm:bg-transparent sm:text-gray-500 sm:shadow-none sm:hover:bg-gray-100 sm:hover:text-purple-700 sm:[&_svg]:size-[22px]`}>
								<MdMic />
							</Button>
						)
					}
				/>
			</div>

			{previewImages.length > 0 && (
				<ImagePreviewDialog
					files={previewImages}
					onFilesChange={setPreviewImages}
					onClose={() => setPreviewImages([])}
					onSend={(files, caption) => {
						setPreviewImages([]);
						sendFiles(files, 'Images', { caption, replyTo: takeReply() });
					}}
				/>
			)}
			{showEncryption && <EncryptionDialog chat={chat} onClose={() => setShowEncryption(false)} />}
			{showGroupInfo && <GroupInfoDialog chat={chat} onClose={() => setShowGroupInfo(false)} onLeft={() => navigate('/chats')} />}
			{forwarding && <ForwardDialog message={forwarding} onClose={() => setForwarding(null)} />}
			{deleting && (
				<ConfirmDialog
					title={deleting.scope === 'everyone' ? 'Delete for everyone?' : 'Delete for you?'}
					text={deleting.scope === 'everyone' ? 'Everyone in this chat will see "This message was deleted". Attached files are removed too.' : 'The message disappears for you only. The other person still sees it.'}
					confirmLabel='Delete'
					onClose={() => setDeleting(null)}
					onConfirm={() => {
						deleteMessage(deleting.message._id, deleting.scope);
						setDeleting(null);
					}}
				/>
			)}

			{/* Voice Message Preview Modal */}
			<Dialog open={isOpen}>
				<DialogContent>
					<DialogTitle>Preview Voice Message</DialogTitle>
					<DialogClose />
					{audioUrl && <RenderAttachment file='audio' url={audioUrl} />}
					<div className='mt-4 flex justify-end'>
						<Button className='mr-3' onClick={cancelRecording}>
							Cancel
						</Button>
						<Button onClick={sendAudioMessage}>Send Voice Message</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
};
