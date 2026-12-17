/**
 * End-to-end encryption with the browser's Web Crypto. No library, nothing here touches the network. See docs/ENCRYPTION.md.
 *
 *  - Every person has an ECDH P-256 key pair. The public half goes to the server, the private half stays on the device.
 *  - Two people's chat key = HKDF-SHA256( ECDH(my private, their public) ). Both sides compute the same AES-256-GCM key,
 *    so I can also read my own sent messages.
 *  - A message is  e2ee:v1:<sender key fingerprint>:<receiver key fingerprint>:<base64url(iv || ciphertext)>
 *    (random 96-bit IV each time; the chat id is bound in as AES-GCM "additional data", so a ciphertext cannot be replayed into another chat).
 *  - A key backup is the private keys, wrapped with AES-GCM under a key from the person's passphrase (PBKDF2-SHA256).
 */

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const ENVELOPE_PREFIX = 'e2ee:v1:';
export const PBKDF2_ITERATIONS = 600_000;

export interface PublicJwk {
	kty: 'EC';
	crv: 'P-256';
	x: string;
	y: string;
}
export interface PrivateJwk extends PublicJwk {
	d: string;
}
export interface Backup {
	salt: string;
	iv: string;
	data: string;
	iterations: number;
	fingerprint: string;
}

export const toB64Url = (bytes: ArrayBuffer | Uint8Array) => {
	const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let binary = '';
	for (const b of view) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const fromB64Url = (text: string) => {
	const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
	return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

export const publicPart = (jwk: PublicJwk): PublicJwk => ({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y });

/** First 16 hex characters of SHA-256(x "." y): the same value the server computes. Also the "safety code" people compare. */
export const fingerprintOf = async (jwk: PublicJwk) => {
	const digest = await subtle.digest('SHA-256', enc.encode(`${jwk.x}.${jwk.y}`));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
};

export const generateKeyPair = async () => {
	const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
	const privateJwk = (await subtle.exportKey('jwk', pair.privateKey)) as PrivateJwk;
	const publicJwk = publicPart(privateJwk);
	return { privateJwk: { ...publicJwk, d: privateJwk.d }, publicJwk, fingerprint: await fingerprintOf(publicJwk) };
};

/** The AES key two people share. `theirPublic` is always the OTHER person's public key; my own sent messages are read with it too. */
export const deriveChatKey = async (myPrivate: PrivateJwk, theirPublic: PublicJwk) => {
	const priv = await subtle.importKey('jwk', myPrivate, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
	const pub = await subtle.importKey('jwk', publicPart(theirPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	const bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
	const hkdf = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
	return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode('vedaz-chat e2ee v1') }, hkdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};

export const encryptText = async (key: CryptoKey, chatId: string, plaintext: string, senderFp: string, receiverFp: string) => {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
	const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(chatId) }, key, enc.encode(plaintext)));
	const packed = new Uint8Array(iv.length + ciphertext.length);
	packed.set(iv);
	packed.set(ciphertext, iv.length);
	return `${ENVELOPE_PREFIX}${senderFp}:${receiverFp}:${toB64Url(packed)}`;
};

/** The two fingerprints in an envelope, or null if it is not one */
export const parseEnvelope = (envelope: string) => {
	if (!envelope.startsWith(ENVELOPE_PREFIX)) return null;
	const [senderFp, receiverFp, body] = envelope.slice(ENVELOPE_PREFIX.length).split(':');
	return senderFp && receiverFp && body ? { senderFp, receiverFp, body } : null;
};

/** Plaintext, or throws if the key is wrong or the message was changed (AES-GCM checks both) */
export const decryptText = async (key: CryptoKey, chatId: string, envelope: string) => {
	const parsed = parseEnvelope(envelope);
	if (!parsed) throw new Error('not an encrypted message');
	const packed = fromB64Url(parsed.body);
	const plain = await subtle.decrypt({ name: 'AES-GCM', iv: packed.slice(0, 12), additionalData: enc.encode(chatId) }, key, packed.slice(12));
	return dec.decode(plain);
};

const passphraseKey = async (passphrase: string, salt: BufferSource, iterations: number) => {
	const base = await subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
	return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};

export interface BackupContents {
	current: string;
	keys: { fingerprint: string; privateJwk: PrivateJwk }[];
}

/** Wraps every private key I have with a passphrase. The result is safe to hand to the server: it cannot be opened without the passphrase. */
export const makeBackup = async (contents: BackupContents, passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<Backup> => {
	const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
	const key = await passphraseKey(passphrase, salt, iterations);
	const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(contents)));
	return { salt: toB64Url(salt), iv: toB64Url(iv), data: toB64Url(data), iterations, fingerprint: contents.current };
};

/** Opens a backup. Throws "wrong passphrase" (AES-GCM fails to authenticate) if the passphrase is wrong. */
export const openBackup = async (backup: Backup, passphrase: string): Promise<BackupContents> => {
	try {
		const key = await passphraseKey(passphrase, fromB64Url(backup.salt), backup.iterations || PBKDF2_ITERATIONS);
		const plain = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64Url(backup.iv) }, key, fromB64Url(backup.data));
		const contents = JSON.parse(dec.decode(plain)) as BackupContents;
		if (!contents?.current || !Array.isArray(contents.keys)) throw new Error('bad contents');
		return contents;
	} catch {
		throw new Error('Wrong passphrase, or the backup is damaged');
	}
};
