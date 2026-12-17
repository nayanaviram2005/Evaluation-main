import type { PrivateJwk } from './primitives';

/**
 * Where this device keeps my private keys: IndexedDB, one record per key, plus a pointer to the current one.
 * The keys are stored as plain JWK (so a passphrase backup can be made from them). They never leave the device except wrapped in a backup.
 * Anyone who can run script in this page can read them: that is the XSS limit written down in docs/ENCRYPTION.md.
 */
export interface LocalKey {
	userId: string;
	fingerprint: string;
	privateJwk: PrivateJwk;
	createdAt: number;
}

const DB_NAME = 'vedaz-chat-e2ee';
const KEYS = 'keys';
const META = 'meta';

const open = () =>
	new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS, { keyPath: ['userId', 'fingerprint'] });
			if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

const run = async <T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) => {
	const db = await open();
	try {
		return await new Promise<T>((resolve, reject) => {
			const request = work(db.transaction(store, mode).objectStore(store));
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	} finally {
		db.close();
	}
};

export const keystore = {
	async all(userId: string): Promise<LocalKey[]> {
		const rows = await run<LocalKey[]>(KEYS, 'readonly', (s) => s.getAll());
		return rows.filter((r) => r.userId === userId);
	},
	async currentFingerprint(userId: string): Promise<string | null> {
		return (await run<string | undefined>(META, 'readonly', (s) => s.get(`current:${userId}`))) ?? null;
	},
	async put(key: LocalKey, makeCurrent: boolean) {
		await run(KEYS, 'readwrite', (s) => s.put(key));
		if (makeCurrent) await run(META, 'readwrite', (s) => s.put(key.fingerprint, `current:${key.userId}`));
	},
	async setCurrent(userId: string, fingerprint: string) {
		await run(META, 'readwrite', (s) => s.put(fingerprint, `current:${userId}`));
	},
};
