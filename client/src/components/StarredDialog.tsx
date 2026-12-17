import { Loader2, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { e2ee } from '~/crypto/service';
import { useAuth } from '~/context/AuthContext';
import { useE2EE } from '~/hooks/useE2EE';
import { fetchChats, INBOX_KEY } from '~/hooks/useChatInbox';
import { api, errorMessage } from '~/lib/api';
import { useSocketEvent } from '~/context/SocketContext';
import type { Message } from '~/types';
import { formatListTime } from '~/utils/format';
import { previewOf } from '~/utils/messages';

/** All my starred messages, newest first. Tapping one opens its chat and jumps to it. */
export const StarredDialog = ({ onClose }: { onClose: () => void }) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	useE2EE(); // starred messages of an encrypted chat are decrypted here, in the browser
	const { data: chats = [] } = useQuery({ queryKey: INBOX_KEY, queryFn: fetchChats });
	const [messages, setMessages] = useState<Message[]>([]);
	const [hasMore, setHasMore] = useState(false);
	const [loading, setLoading] = useState(true);

	const load = async (before?: string) => {
		setLoading(true);
		try {
			const { data } = await api.get('/messages/starred', { params: { before } });
			setMessages((prev) => (before ? [...prev, ...data.messages] : data.messages));
			setHasMore(data.hasMore);
			for (const m of data.messages as Message[]) if (m.encrypted && m.content && user) void e2ee.decryptMany(m.chat, user._id, [{ content: m.content, sender: m.sender }]);
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load starred messages'));
		} finally {
			setLoading(false);
		}
	};
	useEffect(() => {
		load();
	}, []);

	// unstarred here or on another app: it leaves the list
	useSocketEvent<Message>('messageUpdated', (msg) => {
		if (msg.starred === false) setMessages((prev) => prev.filter((m) => m._id !== msg._id));
	});

	const nameOf = (chatId: string) => chats.find((c) => c._id === chatId)?.partner?.name || 'Chat';

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className='max-w-md gap-3'>
				<DialogTitle className='flex items-center gap-2'>
					<Star size={18} className='fill-yellow-400 text-yellow-500' /> Starred messages
				</DialogTitle>
				<div className='max-h-80 overflow-y-auto'>
					{messages.map((m) => (
						<button
							key={m._id}
							type='button'
							onClick={() => {
								onClose();
								navigate(`/chats/${m.chat}?jump=${m._id}`);
							}}
							className='block w-full rounded-lg px-2 py-2 text-left hover:bg-gray-50'
						>
							<span className='flex justify-between text-xs text-gray-500'>
								<span className='font-semibold text-purple-700'>{nameOf(m.chat)}</span>
								<span>{formatListTime(m.createdAt)}</span>
							</span>
							<span className='line-clamp-2 break-words text-sm text-gray-800'>{previewOf(e2ee.view(m).content, !!m.attachments?.length)}</span>
						</button>
					))}
					{loading && <Loader2 className='mx-auto my-6 animate-spin text-purple-500' />}
					{!loading && messages.length === 0 && <p className='py-8 text-center text-sm text-gray-500'>No starred messages yet. Open a message's menu and choose Star.</p>}
					{hasMore && !loading && (
						<button type='button' onClick={() => load(messages[messages.length - 1]._id)} className='mx-auto my-2 block text-sm font-medium text-purple-700'>
							Load more
						</button>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
};
