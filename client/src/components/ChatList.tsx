import { Archive, ArchiveRestore, BellOff, CheckCheck, LogOut, MessageSquarePlus, MoreVertical, Pin, PinOff, Search, Star, Users, Volume2 } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { NotificationPrompt } from '~/components/NotificationPrompt';
import { ProfileDialog } from '~/components/ProfileDialog';
import { StarredDialog } from '~/components/StarredDialog';
import { useAuth } from '~/context/AuthContext';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSettings, ChatSummary } from '~/types';
import { chatAvatar, chatTitle, compareChats, personName, settingsOf } from '~/utils/chats';
import { formatListTime } from '~/utils/format';
import { previewOf } from '~/utils/messages';

type Filter = 'all' | 'unread' | 'archived';

interface ChatListProps {
	chats: ChatSummary[];
	loading: boolean;
	/** chats whose partner is typing right now */
	typing?: Record<string, boolean>;
	onNewChat: () => void;
	onNewGroup: () => void;
}

const TypingText = () => <span className='font-medium text-green-600'>typing…</span>;

const UnreadBadge = ({ count, muted }: { count?: number; muted?: boolean }) =>
	count ? (
		<span className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white ${muted ? 'bg-gray-400' : 'bg-[#641368]'}`}>{count > 99 ? '99+' : count}</span>
	) : null;

const Avatar = ({ src, alt, group }: { src?: string; alt: string; group?: boolean }) =>
	group ? (
		<span className='flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-purple-100 text-[#641368]' aria-hidden>
			<Users size={22} />
		</span>
	) : (
		<img
			src={src ? fileUrl(src) : '/assets/person.jpg'}
			alt={alt}
			className='h-12 w-12 shrink-0 rounded-full object-cover'
			onError={(e) => {
				e.currentTarget.src = '/assets/person.jpg';
			}}
		/>
	);

let savedListScrollTop = 0;

const ChatList = ({ chats, loading, typing = {}, onNewChat, onNewGroup }: ChatListProps) => {
	const navigate = useNavigate();
	const { chatId } = useParams();
	const { user, logout } = useAuth();
	const queryClient = useQueryClient();
	const [showProfile, setShowProfile] = useState(false);
	const [showStarred, setShowStarred] = useState(false);
	const [query, setQuery] = useState('');
	const [filter, setFilter] = useState<Filter>('all');
	const listRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (listRef.current) listRef.current.scrollTop = savedListScrollTop;
	}, [chats.length > 0]);

	const archivedChats = chats.filter((c) => settingsOf(c).archived);
	const activeChats = chats.filter((c) => !settingsOf(c).archived);
	const unreadChats = activeChats.filter((c) => c.unreadCount).length;
	const q = query.trim().toLowerCase();
	const shown = useMemo(() => {
		const pool = filter === 'archived' ? archivedChats : activeChats;
		return pool.filter((c) => (!q || chatTitle(c).toLowerCase().includes(q)) && (filter !== 'unread' || !!c.unreadCount));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chats, q, filter]);
	const filters: { id: Filter; label: string; count?: number }[] = [
		{ id: 'all', label: 'All' },
		{ id: 'unread', label: 'Unread', count: unreadChats },
		{ id: 'archived', label: 'Archived', count: archivedChats.length },
	];

	// Pin / mute / archive: mine alone. The server answers with the same `chatSettings` event my other apps get.
	const changeSettings = async (chat: ChatSummary, changes: Partial<ChatSettings>) => {
		const previous = queryClient.getQueryData<ChatSummary[]>(INBOX_KEY);
		queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => prev.map((c) => (c._id === chat._id ? { ...c, settings: { ...settingsOf(c), ...changes } } : c)).sort(compareChats));
		try {
			await api.put(`/chats/${chat._id}/settings`, changes);
		} catch (err) {
			queryClient.setQueryData(INBOX_KEY, previous);
			toast.error(errorMessage(err, 'Could not change the chat'));
		}
	};

	return (
		<aside className={`${chatId ? 'hidden md:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[340px] lg:w-[380px]`}>
			<div className='flex items-center gap-1 px-4 pb-2 pt-4'>
				<button type='button' aria-label='Your profile' title='Your profile' onClick={() => setShowProfile(true)} className='mr-1 shrink-0 rounded-full'>
					<img
						src={user?.avatarUrl ? fileUrl(user.avatarUrl) : '/assets/person.jpg'}
						alt=''
						className='h-9 w-9 rounded-full object-cover'
						onError={(e) => {
							e.currentTarget.src = '/assets/person.jpg';
						}}
					/>
				</button>
				<h1 className='flex-1 text-[22px] font-bold text-[#641368]'>Chats</h1>
				<button type='button' aria-label='Starred messages' title='Starred messages' onClick={() => setShowStarred(true)} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<Star size={20} />
				</button>
				<button type='button' aria-label='New group' title='New group' onClick={onNewGroup} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<Users size={20} />
				</button>
				<button type='button' aria-label='New chat' title='New chat' onClick={onNewChat} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<MessageSquarePlus size={22} />
				</button>
				<button type='button' aria-label='Log out' title='Log out' onClick={logout} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<LogOut size={20} />
				</button>
			</div>

			<div className='px-3 pb-2'>
				<label className='flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-200'>
					<Search size={18} />
					<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder='Search chats' aria-label='Search chats' className='min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-500' />
				</label>
			</div>

			<div className='flex gap-2 overflow-x-auto px-3 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'>
				{filters.map((f) => (
					<button
						key={f.id}
						type='button'
						onClick={() => setFilter(f.id)}
						className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors ${filter === f.id ? 'bg-purple-100 text-[#641368]' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
					>
						{f.label}
						{!!f.count && <span className='rounded-full bg-[#641368] px-1.5 text-[11px] font-semibold leading-4 text-white'>{f.count}</span>}
					</button>
				))}
			</div>

			<NotificationPrompt />

			<div
				ref={listRef}
				onScroll={(e) => {
					savedListScrollTop = e.currentTarget.scrollTop;
				}}
				className='min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]'
			>
				{loading
					? Array.from({ length: 6 }).map((_, i) => (
							<div key={i} className='flex items-center gap-3 px-3 py-3'>
								<div className='h-12 w-12 animate-pulse rounded-full bg-gray-200' />
								<div className='flex-1 space-y-2'>
									<div className='h-3 w-1/2 animate-pulse rounded bg-gray-200' />
									<div className='h-3 w-3/4 animate-pulse rounded bg-gray-100' />
								</div>
							</div>
					  ))
					: shown.map((chat) => {
							const last = chat.lastMessage;
							const unread = chat.unreadCount || 0;
							const settings = settingsOf(chat);
							const mine = !!last && last.senderId === user?._id && last.type !== 'system';
							const showSender = chat.isGroup && !!last && !mine && last.type !== 'system';
							return (
								<div key={chat._id} className={`group relative flex items-center ${chatId === chat._id ? 'bg-purple-50' : 'hover:bg-gray-50'}`}>
									<button type='button' onClick={() => navigate(`/chats/${chat._id}`)} className='flex min-w-0 flex-1 items-center gap-3 px-3 text-left'>
										<Avatar src={chatAvatar(chat)} alt={chatTitle(chat)} group={chat.isGroup} />
										<div className='flex min-w-0 flex-1 flex-col justify-center border-b border-gray-100 py-3'>
											<div className='flex items-center justify-between gap-2'>
												<span className='truncate text-[16px] font-medium capitalize text-gray-900'>{chatTitle(chat)}</span>
												<span className={`shrink-0 text-xs ${unread && !settings.muted ? 'font-semibold text-[#641368]' : 'text-gray-500'}`}>{formatListTime(last?.createdAt || chat.lastActivityAt)}</span>
											</div>
											<div className='mt-0.5 flex items-center justify-between gap-2'>
												<span className='flex min-w-0 items-center gap-1 truncate text-sm text-gray-500'>
													{typing[chat._id] ? (
														<TypingText />
													) : (
														<>
															{mine && last && <CheckCheck size={16} className={`shrink-0 ${last.status === 'read' ? 'text-purple-500' : 'text-gray-400'}`} />}
															<span className={`truncate ${unread ? 'font-medium text-gray-800' : ''}`}>
																{showSender && `${personName(chat, last.senderId, user?._id ?? '')}: `}
																{last ? previewOf(last.content, last.hasAttachments, last.deleted) : 'No messages yet'}
															</span>
														</>
													)}
												</span>
												<span className='flex shrink-0 items-center gap-1 text-gray-400'>
													{settings.muted && <BellOff size={14} aria-label='Muted' />}
													{settings.pinned && <Pin size={14} aria-label='Pinned' />}
													<UnreadBadge count={unread} muted={settings.muted} />
												</span>
											</div>
										</div>
									</button>
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<button type='button' aria-label={`Options for ${chatTitle(chat)}`} className='mr-1 shrink-0 rounded-full p-1.5 text-gray-500 hover:bg-gray-200 md:opacity-0 md:focus:opacity-100 md:group-hover:opacity-100'>
												<MoreVertical size={16} />
											</button>
										</DropdownMenuTrigger>
										<DropdownMenuContent align='end' className='w-44 rounded-xl p-1.5'>
											<DropdownMenuItem onSelect={() => changeSettings(chat, { pinned: !settings.pinned })} className='gap-2 rounded-lg'>
												{settings.pinned ? <PinOff size={16} /> : <Pin size={16} />} {settings.pinned ? 'Unpin' : 'Pin'}
											</DropdownMenuItem>
											<DropdownMenuItem onSelect={() => changeSettings(chat, { muted: !settings.muted })} className='gap-2 rounded-lg'>
												{settings.muted ? <Volume2 size={16} /> : <BellOff size={16} />} {settings.muted ? 'Unmute' : 'Mute'}
											</DropdownMenuItem>
											<DropdownMenuItem onSelect={() => changeSettings(chat, { archived: !settings.archived })} className='gap-2 rounded-lg'>
												{settings.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />} {settings.archived ? 'Unarchive' : 'Archive'}
											</DropdownMenuItem>
										</DropdownMenuContent>
									</DropdownMenu>
								</div>
							);
					  })}

				{!loading && shown.length === 0 && (
					<div className='px-6 py-16 text-center'>
						<p className='text-sm text-gray-500'>{q || filter !== 'all' ? (filter === 'archived' ? 'No archived chats' : 'No chats match') : 'No chats here yet'}</p>
						{!q && filter === 'all' && (
							<button type='button' onClick={onNewChat} className='mt-4 rounded-full bg-[#641368] px-5 py-2 text-sm font-semibold text-white hover:bg-[#7a1a7e]'>
								Start a chat
							</button>
						)}
					</div>
				)}
			</div>
			{showProfile && <ProfileDialog onClose={() => setShowProfile(false)} />}
			{showStarred && <StarredDialog onClose={() => setShowStarred(false)} />}
		</aside>
	);
};

export default ChatList;
