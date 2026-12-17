import { useEffect, useRef, useState } from 'react';
import { EMOJI_CATEGORIES } from '~/utils/emoji';

interface EmojiPickerProps {
	onPick: (emoji: string) => void;
	onClose: () => void;
	/** the button that opened it: clicks on it are not "outside" (it toggles the picker itself) */
	anchorRef?: React.RefObject<HTMLElement>;
	className?: string;
}

/** A small emoji panel with category tabs. Closes on Escape and on a click outside; every emoji is a real button, so Tab/Enter work. */
export const EmojiPicker = ({ onPick, onClose, anchorRef, className = '' }: EmojiPickerProps) => {
	const [category, setCategory] = useState(EMOJI_CATEGORIES[0].id);
	const panelRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Node;
			if (panelRef.current?.contains(target) || anchorRef?.current?.contains(target)) return;
			onClose();
		};
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKey);
		panelRef.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus();
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKey);
		};
	}, [onClose, anchorRef]);

	const active = EMOJI_CATEGORIES.find((c) => c.id === category) ?? EMOJI_CATEGORIES[0];

	return (
		<div ref={panelRef} role='dialog' aria-label='Emoji picker' className={`z-30 w-[min(21rem,92vw)] rounded-2xl border border-gray-200 bg-white p-2 shadow-xl ${className}`}>
			<div role='tablist' aria-label='Emoji categories' className='mb-1 flex gap-1 border-b border-gray-100 pb-1'>
				{EMOJI_CATEGORIES.map((c) => (
					<button
						key={c.id}
						type='button'
						role='tab'
						aria-selected={c.id === category}
						aria-label={c.label}
						title={c.label}
						onClick={() => setCategory(c.id)}
						className={`flex h-8 flex-1 items-center justify-center rounded-lg text-lg ${c.id === category ? 'bg-purple-100' : 'hover:bg-gray-100'}`}
					>
						{c.icon}
					</button>
				))}
			</div>
			<div role='tabpanel' aria-label={active.label} className='grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto'>
				{active.emojis.map((emoji) => (
					<button key={emoji} type='button' aria-label={emoji} onClick={() => onPick(emoji)} className='flex h-9 items-center justify-center rounded-lg text-xl hover:bg-purple-50 focus:bg-purple-50 focus:outline-none focus:ring-2 focus:ring-purple-300'>
						{emoji}
					</button>
				))}
			</div>
		</div>
	);
};
