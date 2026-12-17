import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PeoplePicker } from '~/components/PeoplePicker';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { api, errorMessage } from '~/lib/api';
import type { ChatSummary, User } from '~/types';

/** Make a group: a name and at least one other person. You become its admin. */
export const GroupDialog = ({ onClose }: { onClose: () => void }) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [name, setName] = useState('');
	const [members, setMembers] = useState<User[]>([]);
	const [saving, setSaving] = useState(false);

	const toggle = (user: User) => setMembers((prev) => (prev.some((m) => m._id === user._id) ? prev.filter((m) => m._id !== user._id) : [...prev, user]));

	const create = async (e: React.FormEvent) => {
		e.preventDefault();
		setSaving(true);
		try {
			const { data } = await api.post('/chats/groups', { name, memberIds: members.map((m) => m._id) });
			const chat = data.chat as ChatSummary;
			queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => (prev.some((c) => c._id === chat._id) ? prev : [{ ...chat, unreadCount: 0 }, ...prev]));
			navigate(`/chats/${chat._id}`);
			onClose();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not create the group'));
			setSaving(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className='max-w-md gap-3'>
				<DialogTitle className='text-xl font-bold text-[#641368]'>New group</DialogTitle>
				<form onSubmit={create} className='space-y-3'>
					<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder='Group name' aria-label='Group name' autoFocus className='h-10 w-full rounded-lg border border-gray-200 px-3 outline-none focus:border-purple-300' />
					{members.length > 0 && (
						<div className='flex flex-wrap gap-1.5'>
							{members.map((m) => (
								<button key={m._id} type='button' onClick={() => toggle(m)} aria-label={`Remove ${m.name}`} className='rounded-full bg-purple-100 px-2.5 py-1 text-xs font-medium text-purple-800 hover:bg-purple-200'>
									{m.name} ×
								</button>
							))}
						</div>
					)}
					<PeoplePicker selected={members.map((m) => m._id)} onToggle={toggle} />
					<div className='flex justify-end gap-2'>
						<Button type='button' variant='ghost' onClick={onClose}>
							Cancel
						</Button>
						<Button type='submit' disabled={saving || !name.trim() || members.length === 0} className='bg-purple-600 text-white hover:bg-purple-700'>
							{saving ? 'Creating…' : `Create group${members.length ? ` (${members.length + 1})` : ''}`}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
};
