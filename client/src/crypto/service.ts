import { api } from '~/lib/api';
import { outbox } from '~/utils/outbox';
import type { ChatSummary, Message } from '~/types';
import { keystore, type LocalKey } from './keystore';
import { decryptText, deriveChatKey, encryptText, fingerprintOf, generateKeyPair, makeBackup, openBackup, parseEnvelope, publicPart, type Backup, type PrivateJwk, type PublicJwk } from './primitives';

/**
 * The browser side of end-to-end encryption: this device's keys, the other people's public keys, and encrypt / decrypt for a chat.
 * One instance for the whole app (like utils/outbox.ts). React reads it through hooks/useE2EE.ts.
 *
 * status:
 *   loading        working out whether this device has my keys
 *   ready          this device has my current key (made here, or restored from a backup)
 *   needs-restore  the server knows a key of mine that this device does not have (new device, cleared browser data).
 *                  Encrypted chats cannot be read here until I restore the backup or start over with new keys.
 *   error          could not set up (no Web Crypto / IndexedDB)
 */
export type E2EEStatus = 'loading' | 'ready' | 'needs-restore' | 'error';

/** What an encrypted message shows on a device that cannot read it */
export const LOCKED_TEXT = '🔒 This message can’t be read on this device';

interface Peer {
	partnerId: string;
	encrypted: boolean;
	fingerprint: string | null;
	publicKey: PublicJwk | null;
}

type Listener = () => void;

class E2EE {
	status: E2EEStatus = 'loading';
	fingerprint: string | null = null;
	hasBackup = false;
	/** bumps whenever something a screen shows could have changed */
	version = 0;

	private userId: string | null = null;
	private keys = new Map<string, LocalKey>();
	private peers = new Map<string, Peer>();
	private oldPublicKeys = new Map<string, PublicJwk>(); // `${userId}:${fingerprint}`
	private chatKeys = new Map<string, Promise<CryptoKey>>(); // `${myFp}:${theirFp}`
	/** ciphertext -> plaintext (null: could not be decrypted here). Ciphertexts are unique, so this is safe to share between chats. */
	private plain = new Map<string, string | null>();
	private listeners = new Set<Listener>();

	subscribe = (listener: Listener) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};
	private changed() {
		this.version += 1;
		this.listeners.forEach((l) => l());
	}

	// ---- Setting up ----
	async init(userId: string) {
		if (this.userId === userId && this.status !== 'loading') return;
		this.reset();
		this.userId = userId;
		try {
			if (!globalThis.crypto?.subtle || !globalThis.indexedDB) throw new Error('This browser has no Web Crypto / IndexedDB');
			for (const k of await keystore.all(userId)) this.keys.set(k.fingerprint, k);
			const currentLocal = await keystore.currentFingerprint(userId);
			const server = (await api.get('/users/me/keys')).data as { keyFingerprint: string | null; backup: Backup | null };
			this.hasBackup = !!server.backup;

			if (!server.keyFingerprint) {
				// first time anywhere: make a key pair here and publish its public half
				await this.createAndPublish();
			} else if (this.keys.has(server.keyFingerprint)) {
				// this device has the key the server knows (maybe not as its "current" if another device switched back and forth)
				if (currentLocal !== server.keyFingerprint) await keystore.setCurrent(userId, server.keyFingerprint);
				this.fingerprint = server.keyFingerprint;
				this.status = 'ready';
			} else {
				this.fingerprint = server.keyFingerprint;
				this.status = 'needs-restore';
			}
		} catch (err) {
			console.error('[e2ee] setup failed:', err);
			this.status = 'error';
		}
		this.changed();
	}

	reset() {
		this.status = 'loading';
		this.fingerprint = null;
		this.hasBackup = false;
		this.userId = null;
		this.keys.clear();
		this.peers.clear();
		this.oldPublicKeys.clear();
		this.chatKeys.clear();
		this.plain.clear();
		this.changed();
	}

	private async createAndPublish() {
		const userId = this.userId!;
		const pair = await generateKeyPair();
		const key: LocalKey = { userId, fingerprint: pair.fingerprint, privateJwk: pair.privateJwk, createdAt: Date.now() };
		await api.put('/users/me/keys', { publicKey: pair.publicJwk });
		await keystore.put(key, true);
		this.keys.set(key.fingerprint, key);
		this.fingerprint = key.fingerprint;
		this.status = 'ready';
		this.chatKeys.clear();
		this.plain.forEach((v, k) => v === null && this.plain.delete(k)); // what was unreadable may be readable now
	}

	// ---- Keys: backup, restore, reset ----
	/** Wraps all my private keys with a passphrase and stores the blob on the server (it cannot open it). */
	async createBackup(passphrase: string) {
		if (this.status !== 'ready' || !this.fingerprint) throw new Error('No key on this device to back up');
		if (passphrase.length < 8) throw new Error('Use at least 8 characters');
		const contents = { current: this.fingerprint, keys: [...this.keys.values()].map((k) => ({ fingerprint: k.fingerprint, privateJwk: k.privateJwk })) };
		const backup = await makeBackup(contents, passphrase);
		await api.put('/users/me/keys', { backup });
		this.hasBackup = true;
		this.changed();
	}

	/** New device: bring my keys back with the backup passphrase. */
	async restoreBackup(passphrase: string) {
		const userId = this.userId!;
		const backup = (await api.get('/users/me/keys')).data.backup as Backup | null;
		if (!backup) throw new Error('There is no backup for this account');
		const contents = await openBackup(backup, passphrase);
		for (const k of contents.keys) {
			// a backup is only trusted if each private key really belongs to the public key it claims
			const fp = await fingerprintOf(publicPart(k.privateJwk));
			if (fp !== k.fingerprint) throw new Error('The backup is damaged');
			const local: LocalKey = { userId, fingerprint: fp, privateJwk: k.privateJwk, createdAt: Date.now() };
			await keystore.put(local, false);
			this.keys.set(fp, local);
		}
		const server = (await api.get('/users/me/keys')).data as { keyFingerprint: string };
		// If the backup holds the key the server knows, that is the one to use. Otherwise the backup is older than the server's key
		// (made on a device I no longer have): fall back to the backup's current key and publish it, so chats work again from here.
		const current = this.keys.get(this.keys.has(server.keyFingerprint) ? server.keyFingerprint : contents.current);
		if (!current) throw new Error('The backup is damaged');
		await keystore.setCurrent(userId, current.fingerprint);
		if (server.keyFingerprint !== current.fingerprint) await api.put('/users/me/keys', { publicKey: publicPart(current.privateJwk) });
		this.fingerprint = current.fingerprint;
		this.status = 'ready';
		this.hasBackup = true;
		this.peers.clear();
		this.chatKeys.clear();
		this.plain.forEach((v, k) => v === null && this.plain.delete(k));
		this.changed();
	}

	/** Lost key and no backup (or a forgotten passphrase): start over. Everything encrypted before stays unreadable for me, and the people I chat with are told the key changed. */
	async resetKeys() {
		await this.createAndPublish();
		await api.put('/users/me/keys', { backup: null });
		this.hasBackup = false;
		this.peers.clear();
		this.changed();
	}

	// ---- The other person ----
	private async peerOf(chatId: string, refresh = false): Promise<Peer> {
		const known = this.peers.get(chatId);
		if (known && !refresh) return known;
		const chat = (await api.get(`/chats/${chatId}`)).data.chat as ChatSummary & { partner: { _id: string; publicKey?: PublicJwk; keyFingerprint?: string } };
		const peer: Peer = { partnerId: chat.partner?._id ?? '', encrypted: !!chat.encrypted, fingerprint: chat.partner?.keyFingerprint ?? null, publicKey: chat.partner?.publicKey ?? null };
		this.peers.set(chatId, peer);
		return peer;
	}

	/** The chat (or the other person's key) changed: forget what we knew */
	forgetPeer(chatId?: string) {
		if (chatId) this.peers.delete(chatId);
		else this.peers.clear();
	}

	private async publicKeyOf(peer: Peer, fingerprint: string): Promise<PublicJwk> {
		if (peer.fingerprint === fingerprint && peer.publicKey) return peer.publicKey;
		const id = `${peer.partnerId}:${fingerprint}`;
		const cached = this.oldPublicKeys.get(id);
		if (cached) return cached;
		const { data } = await api.get(`/users/${peer.partnerId}/keys/${fingerprint}`);
		this.oldPublicKeys.set(id, data.publicKey);
		return data.publicKey;
	}

	private chatKey(mine: LocalKey, theirFp: string, theirPublic: PublicJwk) {
		const id = `${mine.fingerprint}:${theirFp}`;
		let key = this.chatKeys.get(id);
		if (!key) this.chatKeys.set(id, (key = deriveChatKey(mine.privateJwk as PrivateJwk, theirPublic)));
		return key;
	}

	// ---- Encrypt / decrypt ----
	/** Ciphertext for a message I am about to send. Always uses the other person's CURRENT key. */
	async encrypt(chatId: string, text: string, refresh = false): Promise<string> {
		const mine = this.fingerprint ? this.keys.get(this.fingerprint) : undefined;
		if (this.status !== 'ready' || !mine) throw new Error('Your encryption key is not on this device. Restore it first.');
		const peer = await this.peerOf(chatId, refresh);
		if (!peer.fingerprint || !peer.publicKey) throw new Error('The other person has no encryption key');
		const envelope = await encryptText(await this.chatKey(mine, peer.fingerprint, peer.publicKey), chatId, text, mine.fingerprint, peer.fingerprint);
		this.plain.set(envelope, text); // my own screen does not have to decrypt what I just wrote
		return envelope;
	}

	/** Decrypts the ciphertexts of one chat that are not known yet (a message, or the original quoted in a reply). Changes `version` when done. */
	async decryptMany(chatId: string, myId: string, items: { content: string; sender: string }[]) {
		const todo = items.filter((i) => !this.plain.has(i.content));
		if (!todo.length) return;
		let peer: Peer | null = null;
		for (const item of todo) {
			if (this.plain.has(item.content)) continue;
			try {
				const parsed = parseEnvelope(item.content);
				if (!parsed) throw new Error('not an envelope');
				const mineFp = item.sender === myId ? parsed.senderFp : parsed.receiverFp;
				const theirFp = item.sender === myId ? parsed.receiverFp : parsed.senderFp;
				const mine = this.keys.get(mineFp);
				if (!mine) throw new Error('this device does not have that key');
				peer = peer ?? (await this.peerOf(chatId));
				const key = await this.chatKey(mine, theirFp, await this.publicKeyOf(peer, theirFp));
				this.plain.set(item.content, await decryptText(key, chatId, item.content));
			} catch {
				this.plain.set(item.content, null);
			}
		}
		this.changed();
	}

	/** What is already decrypted for this ciphertext: the text, null if it cannot be read here, undefined if not tried yet */
	peek(content: string) {
		return this.plain.get(content);
	}

	/** A message as the screen should show it: plaintext in place of ciphertext (also in the quote of a reply) */
	view<T extends Message>(m: T): T & { locked?: boolean } {
		let out: T & { locked?: boolean } = m;
		if (m.encrypted && m.content) {
			const p = this.plain.get(m.content);
			out = { ...out, content: p ?? '', locked: p === null };
			if (p === null) out.content = LOCKED_TEXT;
		}
		if (m.replyTo?.encrypted && m.replyTo.content) {
			const p = this.plain.get(m.replyTo.content);
			out = { ...out, replyTo: { ...m.replyTo, content: p ?? (p === null ? LOCKED_TEXT : '') } };
		}
		return out;
	}

	/** One-off decrypt for places without a hook (a notification) */
	async textOf(chatId: string, myId: string, message: { content: string; sender: string; encrypted?: boolean }) {
		if (!message.encrypted) return message.content;
		await this.decryptMany(chatId, myId, [message]);
		return this.plain.get(message.content) ?? LOCKED_TEXT;
	}
}

export const e2ee = new E2EE();

// Messages waiting in the outbox for an encrypted chat are encrypted at the moment they are sent
outbox.setEncryptor((chatId, text, refresh) => e2ee.encrypt(chatId, text, refresh));
