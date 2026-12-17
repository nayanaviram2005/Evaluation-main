import { Check, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { fetchChats, INBOX_KEY } from '~/hooks/useChatInbox';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { Message } from '~/types';
import { previewOf } from '~/utils/messages';

const MAX_TARGETS = 5;

/** Pick up to 5 chats to forward a message to. The server checks every target chat again. */
export const ForwardDialog = ({ message, onClose }: { message: Message; onClose: () => void }) => {
	const { data: chats = [], isLoading } = useQuery({ queryKey: INBOX_KEY, queryFn: fetchChats });
	const [picked, setPicked] = useState<string[]>([]);
	const [sending, setSending] = useState(false);

	const toggle = (id: string) =>
		setPicked((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : prev.length >= MAX_TARGETS ? (toast.info(`You can forward to ${MAX_TARGETS} chats at most`), prev) : [...prev, id]));

	const forward = async () => {
		setSending(true);
		try {
			const { data } = await api.post(`/messages/${message.chat}/${message._id}/forward`, { chatIds: picked });
			const failed = (data.results as { ok: boolean }[]).filter((r) => !r.ok).length;
			if (failed) toast.error(`${failed} chat${failed > 1 ? 's' : ''} could not be reached`);
			else toast.success('Message forwarded');
			onClose();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not forward the message'));
		} finally {
			setSending(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className='max-w-md gap-3'>
				<DialogTitle>Forward to…</DialogTitle>
				<p className='line-clamp-2 rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-600'>{previewOf(message.content, !!message.attachments?.length)}</p>
				<div className='max-h-72 overflow-y-auto'>
					{isLoading && <Loader2 className='mx-auto my-6 animate-spin text-purple-500' />}
					{chats.map((chat) => (
						<button key={chat._id} type='button' onClick={() => toggle(chat._id)} aria-pressed={picked.includes(chat._id)} className='flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-gray-50'>
							<img src={chat.partner?.avatarUrl ? fileUrl(chat.partner.avatarUrl) : '/assets/person.jpg'} alt='' className='h-10 w-10 rounded-full object-cover' onError={(e) => (e.currentTarget.src = '/assets/person.jpg')} />
							<span className='min-w-0 flex-1 truncate font-medium'>{chat.partner?.name || 'Deleted user'}</span>
							{picked.includes(chat._id) && <Check size={18} className='text-purple-600' />}
						</button>
					))}
					{!isLoading && chats.length === 0 && <p className='py-6 text-center text-sm text-gray-500'>You have no chats yet</p>}
				</div>
				<div className='flex justify-end gap-2'>
					<Button variant='ghost' onClick={onClose}>
						Cancel
					</Button>
					<Button disabled={!picked.length || sending} onClick={forward} className='bg-purple-600 text-white hover:bg-purple-700'>
						{sending ? 'Sending…' : `Forward${picked.length ? ` (${picked.length})` : ''}`}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
};
