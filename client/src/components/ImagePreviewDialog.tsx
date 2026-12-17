import { ImagePlus, Send, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';

const MAX_IMAGES = 5;
const CAPTION_MAX = 1000;

interface ImagePreviewDialogProps {
	files: File[];
	onFilesChange: (files: File[]) => void;
	onSend: (files: File[], caption: string) => void;
	onClose: () => void;
}

/** Photos you picked, shown large before they are sent: add a caption, remove some, add more */
export const ImagePreviewDialog = ({ files, onFilesChange, onSend, onClose }: ImagePreviewDialogProps) => {
	const [selected, setSelected] = useState(0);
	const [caption, setCaption] = useState('');
	const addRef = useRef<HTMLInputElement>(null);
	// one object URL per file; freed when the file goes away
	const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
	useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
	useEffect(() => setSelected((s) => Math.min(s, Math.max(files.length - 1, 0))), [files.length]);

	const remove = (index: number) => {
		const next = files.filter((_, i) => i !== index);
		if (!next.length) return onClose();
		onFilesChange(next);
	};

	const add = (e: React.ChangeEvent<HTMLInputElement>) => {
		const picked = Array.from(e.target.files || []);
		e.target.value = '';
		if (files.length + picked.length > MAX_IMAGES) toast.info(`You can send up to ${MAX_IMAGES} photos at a time.`);
		onFilesChange([...files, ...picked].slice(0, MAX_IMAGES));
	};

	const submit = () => onSend(files, caption.trim());

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent className='max-w-xl gap-3 p-4 sm:p-6'>
				<DialogTitle>
					Send {files.length} photo{files.length > 1 ? 's' : ''}
				</DialogTitle>
				<div className='flex h-[min(50vh,26rem)] items-center justify-center overflow-hidden rounded-xl bg-gray-100'>
					{urls[selected] && <img src={urls[selected]} alt={`Preview of ${files[selected]?.name || 'photo'}`} className='max-h-full max-w-full object-contain' />}
				</div>
				<div className='flex items-center gap-2 overflow-x-auto pb-1'>
					{files.map((file, i) => (
						<div key={`${file.name}-${i}`} className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 ${i === selected ? 'border-purple-600' : 'border-transparent'}`}>
							<button type='button' onClick={() => setSelected(i)} aria-label={`Show photo ${i + 1}`} className='h-full w-full'>
								<img src={urls[i]} alt='' className='h-full w-full object-cover' />
							</button>
							<button type='button' onClick={() => remove(i)} aria-label={`Remove photo ${i + 1}`} className='absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80'>
								<X size={10} />
							</button>
						</div>
					))}
					{files.length < MAX_IMAGES && (
						<>
							<input ref={addRef} type='file' multiple accept='image/png, image/jpeg, image/jpg, image/gif' className='hidden' onChange={add} />
							<button type='button' onClick={() => addRef.current?.click()} aria-label='Add more photos' className='flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-purple-300 text-purple-600 hover:bg-purple-50'>
								<ImagePlus size={20} />
							</button>
						</>
					)}
				</div>
				<form
					className='flex items-center gap-2'
					onSubmit={(e) => {
						e.preventDefault();
						submit();
					}}
				>
					<input
						value={caption}
						onChange={(e) => setCaption(e.target.value.slice(0, CAPTION_MAX))}
						placeholder='Add a caption…'
						aria-label='Caption'
						autoFocus
						className='h-11 min-w-0 flex-1 rounded-full border border-gray-200 px-4 text-sm outline-none focus:border-purple-300'
					/>
					<Button type='submit' aria-label='Send photos' className='h-11 w-11 shrink-0 rounded-full bg-purple-600 p-0 text-white hover:bg-purple-700'>
						<Send size={18} />
					</Button>
				</form>
			</DialogContent>
		</Dialog>
	);
};
