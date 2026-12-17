const DAY = 24 * 60 * 60 * 1000;
const startOfToday = () => {
	const now = new Date();
	return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
};

export const formatClock = (date: string | Date) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Time shown in the chat list: the clock today, "Yesterday", the weekday this week, else the date */
export const formatListTime = (date?: string | Date) => {
	if (!date) return '';
	const d = new Date(date);
	const today = startOfToday();
	if (d.getTime() >= today) return formatClock(d);
	if (d.getTime() >= today - DAY) return 'Yesterday';
	if (d.getTime() >= today - 6 * DAY) return d.toLocaleDateString([], { weekday: 'long' });
	return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
};

/** The label of a day separator inside a conversation */
export const formatDayLabel = (date: string | Date) => {
	const d = new Date(date);
	const today = startOfToday();
	if (d.getTime() >= today) return 'Today';
	if (d.getTime() >= today - DAY) return 'Yesterday';
	if (d.getTime() >= today - 6 * DAY) return d.toLocaleDateString([], { weekday: 'long' });
	return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
};

export const formatBytes = (bytes = 0) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export const initials = (name = '') =>
	name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((w) => w[0]!.toUpperCase())
		.join('') || '?';

/** "last seen today at 14:05": the same wording as the chat list (today / yesterday / weekday / date) */
export const formatLastSeen = (date?: string | Date | null) => {
	if (!date) return '';
	const d = new Date(date);
	const day = formatListTime(d);
	return day === formatClock(d) ? `last seen today at ${formatClock(d)}` : `last seen ${day === 'Yesterday' ? 'yesterday' : day} at ${formatClock(d)}`;
};
