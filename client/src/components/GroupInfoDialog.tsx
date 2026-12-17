import { Crown, LogOut, Pencil, UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PeoplePicker } from '~/components/PeoplePicker';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { useAuth } from '~/context/AuthContext';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSummary, User } from '~/types';

/** Group details: rename, members, admins, add people, leave. What the server forbids (non-admins) is hidden here too. */
export const GroupInfoDialog = ({ chat, onClose, onLeft }: { chat: ChatSummary; onClose: () => void; onLeft: () => void }) => {
	const { user } = useAuth();
	const me = user?._id ?? '';
	const isAdmin = !!chat.admins?.includes(me);
	const [name, setName] = useState(chat.name ?? '');
	const [adding, setAdding] = useState(false);
	const [toAdd, setToAdd] = useState<User[]>([]);

	const run = async (action: () => Promise<unknown>, failure: string) => {
		try {
			await action(); // the new state comes back to everybody as a `chatUpdated` event
			return true;
		} catch (err) {
			toast.error(errorMessage(err, failure));
			return false;
		}
	};

	const rename = () => name.trim() && name.trim() !== chat.name && run(() => api.patch(`/chats/${chat._id}`, { name }), 'Could not rename the group');
	const addPeople = async () => {
		if (await run(() => api.post(`/chats/${chat._id}/members`, { userIds: toAdd.map((u) => u._id) }), 'Could not add people')) {
			setToAdd([]);
			setAdding(false);
		}
	};
	const remove = (id: string) => run(() => api.delete(`/chats/${chat._id}/members/${id}`), 'Could not remove that person');
	const toggleAdmin = (id: string, admin: boolean) => run(() => api.put(`/chats/${chat._id}/admins/${id}`, { admin }), 'Could not change admin rights');
	const leave = async () => {
		if (await remove(me)) onLeft();
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className='max-h-[85dvh] max-w-md gap-3 overflow-y-auto'>
				<DialogTitle>Group info</DialogTitle>
				<div className='flex items-center gap-2'>
					<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} readOnly={!isAdmin} aria-label='Group name' className='h-10 min-w-0 flex-1 rounded-lg border border-gray-200 px-3 outline-none focus:border-purple-300 read-only:bg-gray-50' />
					{isAdmin && (
						<Button type='button' variant='ghost' size='icon' aria-label='Save the name' onClick={rename} disabled={!name.trim() || name.trim() === chat.name}>
							<Pencil size={16} />
						</Button>
					)}
				</div>
				<p className='text-sm text-gray-500'>{chat.members?.length ?? 0} people</p>
				<ul>
					{chat.members?.map((m) => {
						const admin = !!chat.admins?.includes(m._id);
						return (
							<li key={m._id} className='flex items-center gap-3 py-1.5'>
								<img src={m.avatarUrl ? fileUrl(m.avatarUrl) : '/assets/person.jpg'} alt='' className='h-9 w-9 rounded-full object-cover' onError={(e) => (e.currentTarget.src = '/assets/person.jpg')} />
								<span className='min-w-0 flex-1 truncate font-medium'>
									{m.name}
									{m._id === me && <span className='text-gray-400'> (you)</span>}
								</span>
								{admin && <span className='rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800'>Admin</span>}
								{isAdmin && m._id !== me && (
									<>
										<button type='button' aria-label={admin ? `Remove ${m.name} as admin` : `Make ${m.name} an admin`} title={admin ? 'Remove as admin' : 'Make admin'} onClick={() => toggleAdmin(m._id, !admin)} className='rounded-full p-1.5 text-gray-500 hover:bg-gray-100'>
											<Crown size={16} className={admin ? 'text-yellow-500' : ''} />
										</button>
										<button type='button' aria-label={`Remove ${m.name} from the group`} onClick={() => remove(m._id)} className='rounded-full p-1.5 text-red-500 hover:bg-red-50'>
											<UserMinus size={16} />
										</button>
									</>
								)}
							</li>
						);
					})}
				</ul>
				{isAdmin &&
					(adding ? (
						<div className='space-y-2 rounded-xl border border-gray-100 p-2'>
							<PeoplePicker selected={toAdd.map((u) => u._id)} exclude={chat.members?.map((m) => m._id)} onToggle={(u) => setToAdd((prev) => (prev.some((p) => p._id === u._id) ? prev.filter((p) => p._id !== u._id) : [...prev, u]))} />
							<div className='flex justify-end gap-2'>
								<Button variant='ghost' onClick={() => setAdding(false)}>
									Cancel
								</Button>
								<Button disabled={!toAdd.length} onClick={addPeople} className='bg-purple-600 text-white hover:bg-purple-700'>
									Add {toAdd.length || ''}
								</Button>
							</div>
						</div>
					) : (
						<Button variant='ghost' onClick={() => setAdding(true)} className='justify-start gap-2 text-purple-700'>
							<UserPlus size={16} /> Add people
						</Button>
					))}
				<Button variant='ghost' onClick={leave} className='justify-start gap-2 text-red-600 hover:text-red-700'>
					<LogOut size={16} /> Leave group
				</Button>
			</DialogContent>
		</Dialog>
	);
};
