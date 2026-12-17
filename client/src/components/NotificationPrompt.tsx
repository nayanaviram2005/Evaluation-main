import { Bell, X } from 'lucide-react';
import { useState } from 'react';

const DISMISSED_KEY = 'vedaz-chat-notifications-dismissed';

/**
 * Asks politely for permission to show notifications: a small card the person can ignore, and the browser's own
 * permission dialog only opens after they press "Turn on" (never by itself, never again after "Not now").
 */
export const NotificationPrompt = () => {
	const supported = typeof Notification !== 'undefined';
	const [state, setState] = useState(() => (supported ? Notification.permission : 'denied'));
	const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY) === '1');
	if (!supported || state !== 'default' || dismissed) return null;

	const enable = async () => setState(await Notification.requestPermission());
	const dismiss = () => {
		localStorage.setItem(DISMISSED_KEY, '1');
		setDismissed(true);
	};

	return (
		<div className='mx-3 mb-2 flex items-center gap-3 rounded-xl bg-purple-50 px-3 py-2.5 text-sm' role='region' aria-label='Notifications'>
			<Bell size={18} className='shrink-0 text-[#641368]' />
			<p className='min-w-0 flex-1 text-gray-700'>Get notified about new messages when this tab is in the background?</p>
			<button type='button' onClick={enable} className='shrink-0 rounded-full bg-[#641368] px-3 py-1 text-xs font-semibold text-white hover:bg-[#7a1a7e]'>
				Turn on
			</button>
			<button type='button' onClick={dismiss} aria-label='Not now' title='Not now' className='shrink-0 rounded-full p-1 text-gray-500 hover:bg-purple-100'>
				<X size={16} />
			</button>
		</div>
	);
};
