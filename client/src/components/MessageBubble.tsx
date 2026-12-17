import { Check, CheckCheck, Clock, CornerUpLeft, Forward, Pencil, SmilePlus, Star, Trash2, ChevronDown, Ban } from 'lucide-react';
import { useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { EmojiPicker } from '~/components/EmojiPicker';
import LinkifiedText from '~/components/LinkifiedText';
import RenderAttachment from '~/components/RenderAttachment';
import { fileUrl } from '~/lib/api';
import type { Message } from '~/types';
import { QUICK_REACTIONS } from '~/utils/emoji';
import { fileFormat } from '~/utils/files';
import { formatClock } from '~/utils/format';

/** How long after sending the sender may still edit / delete for everyone (the server enforces the same limits) */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const DELETE_WINDOW_MS = 60 * 60 * 1000;

export interface BubbleActions {
	onReply: (m: Message) => void;
	onEdit: (m: Message) => void;
	onDelete: (m: Message, scope: 'me' | 'everyone') => void;
	onReact: (m: Message, emoji: string | null) => void;
	onStar: (m: Message, starred: boolean) => void;
	onForward: (m: Message) => void;
	onRetry: (id: string) => void;
	/** scroll to a message (a quote was tapped) */
	onJump: (id: string) => void;
}

interface MessageBubbleProps {
	msg: Message;
	mine: boolean;
	myId: string;
	showTail: boolean;
	actions: BubbleActions;
	/** name of a person in this chat, for quotes ("You" for myself) */
	nameOf: (userId: string) => string;
	/** group chats: show who wrote it, above the text */
	senderName?: string;
	/** search text to highlight, and whether this is the match being looked at */
	highlight?: string;
	current?: boolean;
	/** briefly lit after a jump */
	flash?: boolean;
	readOnly?: boolean;
}

const quoteLabel = (kind?: string | null) => (kind === 'image' ? '📷 Photo' : kind === 'video' ? '🎥 Video' : kind === 'audio' ? '🎤 Voice message' : kind ? '📄 Document' : '');

const Tail = ({ mine }: { mine: boolean }) =>
	mine ? (
		<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, right: -9 }}>
			<path d='M0 0 H10 L2 12 H0 Z' fill='#FFE1FE' />
		</svg>
	) : (
		<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, left: -9 }}>
			<path d='M10 0 H0 L8 12 H10 Z' fill='#FFFFFF' />
			{/* the bubble's grey border, continued around the tail */}
			<path d='M10 0.5 H0.9 L8.5 12' fill='none' stroke='#E5E7EB' strokeWidth='1' />
		</svg>
	);

/** One message: quote, files, text, reactions, time and ticks, and the menu with everything you can do to it */
export const MessageBubble = ({ msg, mine, myId, showTail, actions, nameOf, senderName, highlight, current, flash, readOnly }: MessageBubbleProps) => {
	const [picker, setPicker] = useState(false);
	const age = Date.now() - new Date(msg.createdAt).getTime();
	const sending = msg.status === 'sending' || msg.status === 'failed';
	const canEdit = mine && !msg.deleted && !sending && age < EDIT_WINDOW_MS;
	const canDeleteForAll = mine && !msg.deleted && !sending && age < DELETE_WINDOW_MS;

	// reactions grouped: 👍 2 (highlighted when I am one of them)
	const grouped = Object.values(
		(msg.reactions ?? []).reduce<Record<string, { emoji: string; count: number; mine: boolean }>>((acc, r) => {
			const entry = (acc[r.emoji] ||= { emoji: r.emoji, count: 0, mine: false });
			entry.count += 1;
			entry.mine ||= r.user === myId;
			return acc;
		}, {})
	);
	const myReaction = msg.reactions?.find((r) => r.user === myId)?.emoji;

	return (
		<div id={`msg-${msg._id}`} className={`group flex ${mine ? 'justify-end' : 'justify-start'} ${!showTail ? '!mt-1' : ''} ${msg.reactions?.length ? 'pb-3' : ''}`}>
			<div
				className={`relative max-w-[85%] rounded-xl border px-4 py-3 shadow-sm transition-shadow lg:max-w-2xl ${mine ? 'border-[#FFE1FE] bg-[#FFE1FE] text-black' : 'border-gray-200 bg-white text-gray-900'} ${
					showTail ? (mine ? 'rounded-tr-none' : 'rounded-tl-none') : ''
				} ${flash ? 'ring-2 ring-purple-400' : ''}`}
			>
				{/* Pointed tail at the top corner on the sender's side: 8 px stick out into the list's padding and 2 px lie over the bubble's border */}
				{showTail && <Tail mine={mine} />}

				{!readOnly && !msg.deleted && !sending && (
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button
								type='button'
								aria-label='Message options'
								className={`absolute right-1 top-1 z-10 flex h-6 w-6 items-center justify-center rounded-full text-gray-500 opacity-100 hover:bg-black/5 focus:opacity-100 md:opacity-0 md:group-hover:opacity-100 ${mine ? 'bg-[#FFE1FE]/90' : 'bg-white/90'}`}
							>
								<ChevronDown size={16} />
							</button>
						</DropdownMenuTrigger>
						{/* No focus jump back to the menu button: "Reply" / "Edit" move the cursor to the message box */}
						<DropdownMenuContent align={mine ? 'end' : 'start'} className='w-48 rounded-xl p-1.5' onCloseAutoFocus={(e) => e.preventDefault()}>
							<div className='flex items-center justify-between gap-0.5 px-1 pb-1'>
								{QUICK_REACTIONS.map((emoji) => (
									<button key={emoji} type='button' aria-label={`React ${emoji}`} onClick={() => actions.onReact(msg, myReaction === emoji ? null : emoji)} className={`rounded-full p-1 text-lg hover:bg-purple-50 ${myReaction === emoji ? 'bg-purple-100' : ''}`}>
										{emoji}
									</button>
								))}
							</div>
							<DropdownMenuItem onSelect={() => setTimeout(() => setPicker(true), 0)} className='gap-2 rounded-lg'>
								<SmilePlus size={16} /> More reactions
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={() => actions.onReply(msg)} className='gap-2 rounded-lg'>
								<CornerUpLeft size={16} /> Reply
							</DropdownMenuItem>
							{!msg.encrypted && (
								<DropdownMenuItem onSelect={() => actions.onForward(msg)} className='gap-2 rounded-lg'>
									<Forward size={16} /> Forward
								</DropdownMenuItem>
							)}
							<DropdownMenuItem onSelect={() => actions.onStar(msg, !msg.starred)} className='gap-2 rounded-lg'>
								<Star size={16} className={msg.starred ? 'fill-yellow-400 text-yellow-500' : ''} /> {msg.starred ? 'Unstar' : 'Star'}
							</DropdownMenuItem>
							{canEdit && msg.content && (
								<DropdownMenuItem onSelect={() => actions.onEdit(msg)} className='gap-2 rounded-lg'>
									<Pencil size={16} /> Edit
								</DropdownMenuItem>
							)}
							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={() => actions.onDelete(msg, 'me')} className='gap-2 rounded-lg text-red-600 focus:text-red-700'>
								<Trash2 size={16} /> Delete for me
							</DropdownMenuItem>
							{canDeleteForAll && (
								<DropdownMenuItem onSelect={() => actions.onDelete(msg, 'everyone')} className='gap-2 rounded-lg text-red-600 focus:text-red-700'>
									<Trash2 size={16} /> Delete for everyone
								</DropdownMenuItem>
							)}
						</DropdownMenuContent>
					</DropdownMenu>
				)}

				{picker && (
					<div className={`absolute top-full z-30 mt-1 ${mine ? 'right-0' : 'left-0'}`}>
						<EmojiPicker
							onClose={() => setPicker(false)}
							onPick={(emoji) => {
								setPicker(false);
								actions.onReact(msg, emoji);
							}}
						/>
					</div>
				)}

				{msg.deleted ? (
					<p className='flex items-center gap-1.5 text-sm italic text-gray-500'>
						<Ban size={14} /> This message was deleted
					</p>
				) : (
					<>
						{senderName && <p className='mb-0.5 text-xs font-semibold text-purple-700'>{senderName}</p>}
						{msg.forwarded && (
							<p className='mb-1 flex items-center gap-1 text-xs italic text-gray-500'>
								<Forward size={12} /> Forwarded
							</p>
						)}
						{msg.replyTo && (
							<button
								type='button'
								onClick={() => actions.onJump(msg.replyTo!._id)}
								className={`mb-2 block w-full rounded-lg border-l-4 border-purple-500 px-2.5 py-1.5 text-left text-xs ${mine ? 'bg-white/60' : 'bg-gray-100'}`}
								aria-label='Go to the original message'
							>
								<span className='block font-semibold text-purple-700'>{nameOf(msg.replyTo.sender)}</span>
								{msg.replyTo.deleted ? (
									<span className='italic text-gray-500'>Message deleted</span>
								) : (
									<span className='line-clamp-2 break-words text-gray-600'>{msg.replyTo.content || quoteLabel(msg.replyTo.attachmentKind)}</span>
								)}
							</button>
						)}
						{msg.attachments?.map((attachment, index) => (
							<div className='mb-2 max-w-[100%]' key={index}>
								<RenderAttachment file={fileFormat(attachment.url, attachment.kind)} url={fileUrl(attachment.url)} name={attachment.name} />
							</div>
						))}
						{/* A very long word (or link) breaks inside the bubble instead of running out of it */}
						{msg.content && <LinkifiedText className='whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base' text={msg.content.trim()} highlight={highlight} current={current} />}
					</>
				)}

				<p className={`mt-1 flex items-center justify-end gap-1 text-right text-[10px] ${mine ? 'text-black/60' : 'text-gray-400'}`}>
					{msg.starred && <Star size={10} className='fill-yellow-400 text-yellow-500' aria-label='Starred' />}
					{msg.editedAt && !msg.deleted && <span>edited</span>}
					<span>{formatClock(msg.createdAt)}</span>
					{mine && (
						<span>
							{msg.status === 'sending' && <Clock className='inline h-3 w-3 text-gray-500' />}
							{msg.status === 'failed' && (
								<button type='button' onClick={() => actions.onRetry(msg._id)} className='font-medium text-red-600 underline'>
									Not sent, tap to retry
								</button>
							)}
							{(!msg.status || msg.status === 'sent') && <Check className='inline h-3 w-3 text-gray-500' />}
							{msg.status === 'delivered' && <CheckCheck className='inline h-3.5 w-3.5 text-gray-500' />}
							{msg.status === 'read' && <CheckCheck className='inline h-3.5 w-3.5 text-sky-500' />}
						</span>
					)}
				</p>

				{grouped.length > 0 && (
					<div className={`absolute -bottom-3 flex gap-1 ${mine ? 'right-3' : 'left-3'}`}>
						{grouped.map((g) => (
							<button
								key={g.emoji}
								type='button'
								aria-label={`${g.emoji} ${g.count}${g.mine ? ', your reaction, tap to remove' : ''}`}
								onClick={() => !readOnly && actions.onReact(msg, g.mine ? null : g.emoji)}
								className={`flex items-center gap-0.5 rounded-full border bg-white px-1.5 py-0.5 text-xs shadow-sm ${g.mine ? 'border-purple-400' : 'border-gray-200'}`}
							>
								<span>{g.emoji}</span>
								{g.count > 1 && <span className='font-medium text-gray-600'>{g.count}</span>}
							</button>
						))}
					</div>
				)}
			</div>
		</div>
	);
};
