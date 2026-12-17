import { Camera, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { EncryptionDialog } from '~/components/EncryptionDialog';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { useAuth } from '~/context/AuthContext';
import { api, errorMessage, fileUrl } from '~/lib/api';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

/** Change my name, "about" and picture. The server tells the people I chat with, so they see it without reloading. */
export const ProfileDialog = ({ onClose }: { onClose: () => void }) => {
	const { user, updateUser } = useAuth();
	const [name, setName] = useState(user?.name ?? '');
	const [about, setAbout] = useState(user?.about ?? '');
	const [avatar, setAvatar] = useState<File | null>(null);
	const [removeAvatar, setRemoveAvatar] = useState(false);
	const [saving, setSaving] = useState(false);
	const [showKeys, setShowKeys] = useState(false);
	const fileRef = useRef<HTMLInputElement>(null);
	const [preview, setPreview] = useState<string | null>(null);
	useEffect(() => {
		if (!avatar) return setPreview(null);
		const url = URL.createObjectURL(avatar);
		setPreview(url);
		return () => URL.revokeObjectURL(url);
	}, [avatar]);

	const shown = preview ?? (!removeAvatar && user?.avatarUrl ? fileUrl(user.avatarUrl) : '/assets/person.jpg');

	const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = '';
		if (!file) return;
		if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) return toast.error('Please choose a PNG, JPG, GIF or WebP picture');
		if (file.size > MAX_AVATAR_BYTES) return toast.error('The picture is too large (max 5 MB)');
		setAvatar(file);
		setRemoveAvatar(false);
	};

	const save = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) return toast.error('Please enter your name');
		const form = new FormData();
		form.append('name', name.trim());
		form.append('about', about.trim());
		if (avatar) form.append('avatar', avatar);
		else if (removeAvatar) form.append('removeAvatar', 'true');
		setSaving(true);
		try {
			const { data } = await api.patch('/users/me', form);
			updateUser(data.user);
			toast.success('Profile updated');
			onClose();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not save your profile'));
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className='max-w-sm'>
				<DialogTitle>Your profile</DialogTitle>
				<form onSubmit={save} className='space-y-4'>
					<div className='flex flex-col items-center gap-2'>
						<div className='relative'>
							<img src={shown} alt='Your picture' className='h-24 w-24 rounded-full object-cover' onError={(e) => (e.currentTarget.src = '/assets/person.jpg')} />
							<button type='button' aria-label='Choose a picture' onClick={() => fileRef.current?.click()} className='absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-purple-600 text-white shadow hover:bg-purple-700'>
								<Camera size={16} />
							</button>
						</div>
						<input ref={fileRef} type='file' accept='image/png, image/jpeg, image/gif, image/webp' className='hidden' onChange={pick} />
						{(user?.avatarUrl || avatar) && !removeAvatar && (
							<button
								type='button'
								onClick={() => {
									setAvatar(null);
									setRemoveAvatar(true);
								}}
								className='flex items-center gap-1 text-xs text-red-600'
							>
								<Trash2 size={12} /> Remove picture
							</button>
						)}
					</div>
					<label className='block text-sm font-medium text-gray-700'>
						Name
						<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className='mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 outline-none focus:border-purple-300' />
					</label>
					<label className='block text-sm font-medium text-gray-700'>
						About
						<textarea value={about} onChange={(e) => setAbout(e.target.value)} maxLength={140} rows={2} className='mt-1 w-full resize-none rounded-lg border border-gray-200 px-3 py-2 outline-none focus:border-purple-300' />
						<span className='block text-right text-xs text-gray-400'>{about.length}/140</span>
					</label>
					<button type='button' onClick={() => setShowKeys(true)} className='flex items-center gap-1.5 text-sm text-[#641368] underline'>
						<ShieldCheck size={16} /> Encryption key &amp; backup
					</button>
					<div className='flex justify-end gap-2'>
						<Button type='button' variant='ghost' onClick={onClose}>
							Cancel
						</Button>
						<Button type='submit' disabled={saving} className='bg-purple-600 text-white hover:bg-purple-700'>
							{saving ? 'Saving…' : 'Save'}
						</Button>
					</div>
				</form>
			</DialogContent>
			{showKeys && <EncryptionDialog onClose={() => setShowKeys(false)} />}
		</Dialog>
	);
};
