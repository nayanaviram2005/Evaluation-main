import { Check, Loader2, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { User } from '~/types';

interface PeoplePickerProps {
	selected: string[];
	onToggle: (user: User) => void;
	/** people to leave out of the list (already in the group) */
	exclude?: string[];
}

/** Search people by name (or exact email) and tick several of them */
export const PeoplePicker = ({ selected, onToggle, exclude = [] }: PeoplePickerProps) => {
	const [search, setSearch] = useState('');
	const [people, setPeople] = useState<User[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		setLoading(true);
		const timer = setTimeout(() => {
			api
				.get('/users', { params: { search } })
				.then(({ data }) => setPeople((data.users as User[]).filter((u) => !exclude.includes(u._id))))
				.catch((err) => toast.error(errorMessage(err)))
				.finally(() => setLoading(false));
		}, 250);
		return () => clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [search]);

	return (
		<div>
			<label className='mb-2 flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:ring-2 focus-within:ring-purple-200'>
				<Search size={16} />
				<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder='Search by name or exact email' aria-label='Search people' className='min-w-0 flex-1 bg-transparent text-sm text-gray-900 outline-none placeholder:text-gray-500' />
			</label>
			<ul className='max-h-56 overflow-y-auto [scrollbar-width:thin]'>
				{loading ? (
					<li className='flex justify-center py-6'>
						<Loader2 className='animate-spin text-purple-500' />
					</li>
				) : people.length === 0 ? (
					<li className='py-6 text-center text-sm text-gray-500'>Nobody found</li>
				) : (
					people.map((p) => (
						<li key={p._id}>
							<button type='button' onClick={() => onToggle(p)} aria-pressed={selected.includes(p._id)} className='flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-gray-50'>
								<img src={p.avatarUrl ? fileUrl(p.avatarUrl) : '/assets/person.jpg'} alt='' className='h-10 w-10 shrink-0 rounded-full object-cover' onError={(e) => (e.currentTarget.src = '/assets/person.jpg')} />
								<span className='min-w-0 flex-1 truncate font-medium capitalize text-gray-900'>{p.name}</span>
								{selected.includes(p._id) && <Check size={18} className='text-purple-600' />}
							</button>
						</li>
					))
				)}
			</ul>
		</div>
	);
};
