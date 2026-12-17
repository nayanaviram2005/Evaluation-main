import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';

interface ConfirmDialogProps {
	title: string;
	text: string;
	confirmLabel: string;
	onConfirm: () => void;
	onClose: () => void;
}

export const ConfirmDialog = ({ title, text, confirmLabel, onConfirm, onClose }: ConfirmDialogProps) => (
	<Dialog open onOpenChange={(open) => !open && onClose()}>
		<DialogContent className='max-w-sm'>
			<DialogTitle>{title}</DialogTitle>
			<p className='text-sm text-gray-600'>{text}</p>
			<div className='flex justify-end gap-2'>
				<Button variant='ghost' onClick={onClose}>
					Cancel
				</Button>
				<Button className='bg-red-600 text-white hover:bg-red-700' onClick={onConfirm}>
					{confirmLabel}
				</Button>
			</div>
		</DialogContent>
	</Dialog>
);
