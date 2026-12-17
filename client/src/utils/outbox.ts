import type { Socket } from 'socket.io-client';

export interface OutboxItem {
	/** the message id made in the browser: the server stores an id once, so sending it twice never duplicates */
	id: string;
	chatId: string;
	/** the text as typed. For an encrypted chat it is encrypted just before sending (it waits here in plain text, on this device only). */
	text: string;
	encrypt?: boolean;
	replyTo?: string;
	createdAt: string;
	/** the server refused it (not a connection problem): it waits for the person to tap "retry" */
	failed?: boolean;
	error?: string;
}

interface AckResult {
	ok: boolean;
	error?: string;
	code?: string;
	retryAfterMs?: number;
}

type Listener = (event: { type: 'failed'; id: string; error: string }) => void;

const ACK_TIMEOUT_MS = 10_000;
const RETRY_EVERY_MS = 5_000;

/**
 * Text messages that have not been confirmed by the server yet. They are kept in localStorage (so they survive a reload),
 * shown as "sending", and sent ONE AT A TIME IN ORDER whenever the socket is connected.
 * A lost connection or a lost answer is never a failure: the same message (same id) is simply sent again later.
 * Only a refusal from the server ("reply not found") marks a message as failed.
 */
class Outbox {
	private items: OutboxItem[] = [];
	private socket: Socket | null = null;
	private key = '';
	private flushing = false;
	private timer: ReturnType<typeof setInterval> | undefined;
	private listeners = new Set<Listener>();
	private encryptor: ((chatId: string, text: string, refresh: boolean) => Promise<string>) | null = null;
	private refreshKeys = new Set<string>(); // ids whose chat key was reported stale by the server
	private keyRetries = new Map<string, number>();

	/** How to encrypt the text of an item marked `encrypt` (set once by the encryption service) */
	setEncryptor(fn: (chatId: string, text: string, refresh: boolean) => Promise<string>) {
		this.encryptor = fn;
	}

	/** Start for a logged-in person with their socket. Returns the function that stops it. */
	attach(socket: Socket, userId: string) {
		this.socket = socket;
		this.key = `vedaz-outbox:${userId}`;
		this.items = this.read();
		const flush = () => void this.flush();
		const onSent = (m: { _id: string }) => this.remove(m._id);
		socket.on('connect', flush);
		socket.on('messageSent', onSent);
		window.addEventListener('online', flush);
		this.timer = setInterval(flush, RETRY_EVERY_MS);
		flush();
		return () => {
			socket.off('connect', flush);
			socket.off('messageSent', onSent);
			window.removeEventListener('online', flush);
			clearInterval(this.timer);
			this.socket = null;
			this.items = [];
		};
	}

	subscribe(listener: Listener) {
		this.listeners.add(listener);
		return () => void this.listeners.delete(listener);
	}

	forChat(chatId: string) {
		return this.items.filter((i) => i.chatId === chatId);
	}

	enqueue(item: OutboxItem) {
		this.items = [...this.items.filter((i) => i.id !== item.id), item];
		this.write();
		void this.flush();
	}

	/** Tap "retry" on a refused message */
	retry(id: string) {
		const item = this.items.find((i) => i.id === id);
		if (!item) return false;
		this.enqueue({ ...item, failed: false, error: undefined });
		return true;
	}

	private remove(id: string) {
		if (!this.items.some((i) => i.id === id)) return;
		this.items = this.items.filter((i) => i.id !== id);
		this.write();
	}

	private async emit(item: OutboxItem): Promise<AckResult | null> {
		let message = item.text;
		if (item.encrypt) {
			try {
				message = await this.encryptor!(item.chatId, item.text, this.refreshKeys.delete(item.id));
			} catch (err) {
				// no key on this device, or the other person has none: not a connection problem, so it is a failure the person can see
				return { ok: false, error: err instanceof Error ? err.message : 'Could not encrypt the message' };
			}
		}
		return new Promise<AckResult | null>((resolve) => {
			this.socket!.timeout(ACK_TIMEOUT_MS).emit('newMessage', { chatId: item.chatId, message, _id: item.id, replyTo: item.replyTo, encrypted: item.encrypt === true }, (err: Error | null, res?: AckResult) =>
				resolve(err || !res ? null : res)
			);
		});
	}

	private async flush() {
		if (this.flushing || !this.socket?.connected) return;
		this.flushing = true;
		try {
			for (const item of [...this.items]) {
				if (item.failed) continue;
				const res = await this.emit(item);
				if (!res || !this.socket?.connected) break; // no answer: stop here, try again later, keep the order
				if (res.ok) this.remove(item.id);
				else if (res.code === 'KEYS_CHANGED' && (this.keyRetries.get(item.id) ?? 0) < 3) {
					this.keyRetries.set(item.id, (this.keyRetries.get(item.id) ?? 0) + 1);
					// the other person changed their key a moment ago: fetch it and encrypt again, same message id
					this.refreshKeys.add(item.id);
					setTimeout(() => void this.flush(), 300);
					break;
				} else if (res.code === 'RATE_LIMITED' && res.retryAfterMs) {
					// Sending too fast is not a refusal of this message: wait as long as the server asks, then go on in order
					setTimeout(() => void this.flush(), Math.min(res.retryAfterMs, 60000) + 50);
					break;
				} else {
					const error = res.error || 'Could not send the message';
					this.items = this.items.map((i) => (i.id === item.id ? { ...i, failed: true, error } : i));
					this.write();
					this.listeners.forEach((l) => l({ type: 'failed', id: item.id, error }));
				}
			}
		} finally {
			this.flushing = false;
		}
	}

	private read(): OutboxItem[] {
		try {
			const parsed = JSON.parse(localStorage.getItem(this.key) || '[]');
			return Array.isArray(parsed) ? parsed.filter((i) => i && typeof i.id === 'string' && typeof i.chatId === 'string' && typeof i.text === 'string') : [];
		} catch {
			return [];
		}
	}

	private write() {
		try {
			localStorage.setItem(this.key, JSON.stringify(this.items));
		} catch {
			/* storage full or blocked: the message is still sent while the page stays open */
		}
	}
}

export const outbox = new Outbox();
