import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { useAuth } from '~/context/AuthContext';
import { useE2EE } from '~/hooks/useE2EE';
import { api, errorMessage } from '~/lib/api';
import type { ChatSummary } from '~/types';

/** "a1b2 c3d4 e5f6 0718": the short code two people compare to be sure nobody swapped a key */
const safetyCode = (fp?: string | null) => (fp ? fp.replace(/(.{4})/g, '$1 ').trim() : '—');

/**
 * Your encryption key on this device, and (when opened from a chat) that chat's encryption.
 * What it protects and what it does not is written down in docs/ENCRYPTION.md.
 */
export const EncryptionDialog = ({ chat, onClose }: { chat?: ChatSummary; onClose: () => void }) => {
	const e2ee = useE2EE();
	const { user } = useAuth();
	const [passphrase, setPassphrase] = useState('');
	const [confirmReset, setConfirmReset] = useState(false);
	const [busy, setBusy] = useState(false);

	const run = async (work: () => Promise<void>, ok: string) => {
		setBusy(true);
		try {
			await work();
			setPassphrase('');
			setConfirmReset(false);
			toast.success(ok);
		} catch (err) {
			toast.error(errorMessage(err, 'That did not work'));
		} finally {
			setBusy(false);
		}
	};

	const partner = chat && !chat.isGroup ? chat.partner : null;
	const partnerReady = !!partner?.keyFingerprint;

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className='max-h-[90dvh] max-w-md overflow-y-auto'>
				<DialogTitle className='flex items-center gap-2'>
					<ShieldCheck size={20} className='text-[#641368]' />
					End-to-end encryption
				</DialogTitle>

				{partner && (
					<section className='space-y-2 rounded-lg bg-purple-50 p-3 text-sm text-gray-700'>
						{chat?.encrypted ? (
							<>
								<p className='flex items-center gap-1.5 font-medium text-[#641368]'>
									<Lock size={14} /> Messages in this chat are end-to-end encrypted
								</p>
								<p>
									The server stores only scrambled text it cannot read. Files and photos you send here are <b>not</b> encrypted, and neither are messages from before it was turned on.
								</p>
								<p className='text-xs text-gray-500'>To check that nobody is in the middle, compare these codes in person or on a call:</p>
								<p className='font-mono text-xs'>
									You: {safetyCode(e2ee.fingerprint)}
									<br />
									{partner.name}: {safetyCode(partner.keyFingerprint)}
								</p>
							</>
						) : (
							<>
								<p>
									Turn on end-to-end encryption for this chat: from then on, <b>{partner.name}</b> and you are the only ones who can read new text messages.
								</p>
								<ul className='list-disc pl-5 text-xs text-gray-600'>
									<li>It cannot be turned off again, and older messages stay as they were.</li>
									<li>Search finds only messages you have loaded on screen, and encrypted messages cannot be forwarded.</li>
									<li>Photos, voice notes and files are not encrypted.</li>
									<li>If you lose your key (and have no backup), you lose the history of encrypted chats.</li>
								</ul>
								{!partnerReady && <p className='text-xs text-amber-700'>{partner.name} has not set up encryption yet. They need to open the app once.</p>}
								<Button
									disabled={busy || e2ee.status !== 'ready' || !partnerReady}
									className='bg-[#641368] text-white hover:bg-[#4f0f52]'
									onClick={() => run(async () => void (await api.put(`/chats/${chat!._id}/encryption`, { enabled: true })), 'Encryption is on')}
								>
									Turn on encryption
								</Button>
							</>
						)}
					</section>
				)}

				<section className='space-y-3 text-sm text-gray-700'>
					<h3 className='flex items-center gap-1.5 font-medium'>
						<KeyRound size={16} /> Your key on this device
					</h3>

					{e2ee.status === 'loading' && <p>Setting up…</p>}
					{e2ee.status === 'error' && <p className='text-red-600'>This browser can’t do encryption (it needs Web Crypto and IndexedDB), so encrypted chats can’t be used here.</p>}

					{e2ee.status === 'needs-restore' && (
						<>
							<p className='rounded-lg bg-amber-50 p-3 text-amber-800'>
								<b>{user?.name}, this device doesn’t have your key.</b> Encrypted messages show as locked here until you restore it.
							</p>
							{e2ee.hasBackup ? (
								<form
									className='space-y-2'
									onSubmit={(e) => {
										e.preventDefault();
										void run(() => e2ee.restoreBackup(passphrase), 'Key restored');
									}}
								>
									<label className='block text-xs text-gray-600'>Backup passphrase</label>
									<Input type='password' autoComplete='off' value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder='The passphrase you chose for the backup' />
									<Button type='submit' disabled={busy || !passphrase} className='bg-[#641368] text-white hover:bg-[#4f0f52]'>
										Restore my key
									</Button>
								</form>
							) : (
								<p>There is no backup for this account, so the old key can’t be recovered.</p>
							)}
						</>
					)}

					{e2ee.status === 'ready' && (
						<>
							<p>
								Safety code: <span className='font-mono text-xs'>{safetyCode(e2ee.fingerprint)}</span>
							</p>
							<form
								className='space-y-2'
								onSubmit={(e) => {
									e.preventDefault();
									void run(() => e2ee.createBackup(passphrase), 'Backup saved');
								}}
							>
								<p className={e2ee.hasBackup ? 'text-green-700' : 'text-amber-700'}>
									{e2ee.hasBackup ? 'A backup of your key is saved.' : 'No backup yet. If you lose this device you lose your encrypted history.'}
								</p>
								<label className='block text-xs text-gray-600'>{e2ee.hasBackup ? 'Replace the backup with a new passphrase' : 'Choose a backup passphrase (8+ characters, not your password)'}</label>
								<Input type='password' autoComplete='new-password' value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
								<p className='text-xs text-gray-500'>Your key is locked with this passphrase before it leaves your browser. We can’t open it, and can’t recover the passphrase for you.</p>
								<Button type='submit' disabled={busy || passphrase.length < 8} className='bg-[#641368] text-white hover:bg-[#4f0f52]'>
									{e2ee.hasBackup ? 'Update backup' : 'Save backup'}
								</Button>
							</form>
						</>
					)}

					{(e2ee.status === 'needs-restore' || e2ee.status === 'ready') && (
						<div className='border-t pt-3'>
							{confirmReset ? (
								<div className='space-y-2'>
									<p className='text-red-700'>
										Make a new key? Everything encrypted with the old one becomes <b>unreadable for you</b>, and people you chat with are told your key changed. This can’t be undone.
									</p>
									<div className='flex gap-2'>
										<Button variant='ghost' onClick={() => setConfirmReset(false)}>
											Keep my key
										</Button>
										<Button disabled={busy} className='bg-red-600 text-white hover:bg-red-700' onClick={() => run(() => e2ee.resetKeys(), 'New key created')}>
											Yes, make a new key
										</Button>
									</div>
								</div>
							) : (
								<button type='button' className='text-xs text-red-600 underline' onClick={() => setConfirmReset(true)}>
									{e2ee.status === 'ready' ? 'Make a new key…' : 'Lost it? Start over with a new key…'}
								</button>
							)}
						</div>
					)}
				</section>
			</DialogContent>
		</Dialog>
	);
};
