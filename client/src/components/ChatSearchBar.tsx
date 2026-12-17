import { ChevronDown, ChevronUp, Loader2, Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { toast } from 'sonner';
import type { Message } from '~/types';

interface ChatSearchBarProps {
	chatId: string;
	/** show the message with this id (load it first if it is not on screen yet) */
	onJump: (id: string) => void;
	/** the text to highlight and the match being looked at */
	onChange: (state: { query: string; currentId: string | null }) => void;
	onClose: () => void;
}

const PAGE = 20;

/** Search box in the chat header: finds matches on the server (also in messages that are not loaded), steps through them newest first */
export const ChatSearchBar = ({ chatId, onJump, onChange, onClose }: ChatSearchBarProps) => {
	const [query, setQuery] = useState('');
	const [ids, setIds] = useState<string[]>([]);
	const [index, setIndex] = useState(0);
	const [hasMore, setHasMore] = useState(false);
	const [busy, setBusy] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const latest = useRef(0); // ignores the answer of an older request

	useEffect(() => inputRef.current?.focus(), []);

	const search = useCallback(
		async (text: string, before?: string): Promise<string[]> => {
			const ticket = ++latest.current;
			setBusy(true);
			try {
				const { data } = await api.get(`/messages/search/${chatId}`, { params: { q: text, before, limit: PAGE } });
				if (ticket !== latest.current) return [];
				const found = (data.results as Message[]).map((m) => m._id);
				setIds((prev) => (before ? [...prev, ...found] : found));
				setHasMore(data.hasMore);
				if (!before) {
					setIndex(0);
					if (found[0]) onJump(found[0]);
				}
				return found;
			} catch (err) {
				if (ticket === latest.current) toast.error(errorMessage(err, 'Search failed'));
				return [];
			} finally {
				if (ticket === latest.current) setBusy(false);
			}
		},
		[chatId, onJump]
	);

	// search 300 ms after the last key
	useEffect(() => {
		const text = query.trim();
		if (!text) {
			latest.current++;
			setIds([]);
			setHasMore(false);
			setBusy(false);
			return;
		}
		const timer = setTimeout(() => search(text), 300);
		return () => clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [query]);

	useEffect(() => onChange({ query: query.trim(), currentId: ids[index] ?? null }), [query, ids, index]); // eslint-disable-line react-hooks/exhaustive-deps

	const go = async (delta: 1 | -1) => {
		if (!ids.length) return;
		let all = ids;
		const next = index + delta; // "older" = further down the list: results are newest first
		if (next >= ids.length) {
			if (!hasMore) return;
			all = [...ids, ...(await search(query.trim(), ids[ids.length - 1]))];
		}
		if (next < 0 || !all[next]) return;
		setIndex(next);
		onJump(all[next]);
	};

	return (
		<div className='flex items-center gap-2 border-b bg-white px-3 py-2'>
			<label className='flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-gray-100 px-3 text-gray-500 focus-within:ring-2 focus-within:ring-purple-200'>
				<Search size={16} />
				<input
					ref={inputRef}
					value={query}
					onChange={(e) => setQuery(e.target.value.slice(0, 100))}
					onKeyDown={(e) => {
						if (e.key === 'Escape') onClose();
						if (e.key === 'Enter') go(e.shiftKey ? -1 : 1);
					}}
					placeholder='Search in this chat'
					aria-label='Search in this chat'
					className='min-w-0 flex-1 bg-transparent text-sm text-gray-900 outline-none placeholder:text-gray-500'
				/>
				{busy && <Loader2 size={16} className='animate-spin' />}
			</label>
			<span className='w-16 shrink-0 text-center text-xs text-gray-500' aria-live='polite'>
				{query.trim() && !busy ? (ids.length ? `${index + 1}${hasMore ? '+' : `/${ids.length}`}` : 'No match') : ''}
			</span>
			{/* results are newest first, so "up" (older) is the next result */}
			<button type='button' aria-label='Previous (older) match' disabled={!ids.length || (index >= ids.length - 1 && !hasMore)} onClick={() => go(1)} className='rounded-full p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-40'>
				<ChevronUp size={18} />
			</button>
			<button type='button' aria-label='Next (newer) match' disabled={index <= 0} onClick={() => go(-1)} className='rounded-full p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-40'>
				<ChevronDown size={18} />
			</button>
			<button type='button' aria-label='Close search' onClick={onClose} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
				<X size={18} />
			</button>
		</div>
	);
};
