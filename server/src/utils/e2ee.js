// End-to-end encryption helpers (server side). The server never sees a key it could decrypt with: it stores PUBLIC keys,
// an opaque passphrase-wrapped backup of a private key, and message text that is already ciphertext. See docs/ENCRYPTION.md.
const crypto = require('crypto');
const HttpError = require('./httpError');

const ENVELOPE_MAX = 12000;
// e2ee:v1:<sender key fingerprint>:<receiver key fingerprint>:<base64url(iv || AES-GCM ciphertext)>
const ENVELOPE = /^e2ee:v1:([0-9a-f]{16}):([0-9a-f]{16}):[A-Za-z0-9_-]{24,}$/;

const b64url = /^[A-Za-z0-9_-]{1,100}$/;

/** A P-256 public key in JWK form, reduced to the fields we keep. Throws 400 for anything else (never store private material). */
const cleanPublicJwk = (jwk) => {
	if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !b64url.test(jwk.x || '') || !b64url.test(jwk.y || '')) throw new HttpError(400, 'That is not a valid public key');
	return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
};

/** Short id of a public key. The browser computes the same value, so people can compare "safety codes". */
const fingerprintOf = (jwk) => crypto.createHash('sha256').update(`${jwk.x}.${jwk.y}`).digest('hex').slice(0, 16);

const currentKey = (user) => (user?.publicKeys?.length ? user.publicKeys[user.publicKeys.length - 1] : null);

/** The person's current key, as the apps need it: { publicKey, keyFingerprint } or nulls. */
const keyInfo = (user) => {
	const key = currentKey(user);
	return { publicKey: key?.jwk || null, keyFingerprint: key?.fingerprint || null };
};

/** An opaque blob the browser made (salt, iv, ciphertext as base64url). We only check it is small and well-formed. */
const cleanBackup = (backup) => {
	if (backup == null) return null;
	const fields = ['salt', 'iv', 'data'];
	if (typeof backup !== 'object' || fields.some((f) => typeof backup[f] !== 'string' || !/^[A-Za-z0-9_-]{1,4000}$/.test(backup[f]))) throw new HttpError(400, 'Invalid key backup');
	return { salt: backup.salt, iv: backup.iv, data: backup.data, fingerprint: String(backup.fingerprint || '').slice(0, 16), iterations: Math.min(Math.max(Number(backup.iterations) || 600000, 100000), 5000000) };
};

/**
 * Is `content` an acceptable ciphertext from `sender` to `receiver` in a direct chat? Both fingerprints must be the CURRENT keys,
 * otherwise the other person could not decrypt it (they changed their key a moment ago): the app refreshes the key and tries again.
 */
const assertEnvelope = (content, sender, receiver) => {
	const match = ENVELOPE.exec(content || '');
	if (!match || content.length > ENVELOPE_MAX) throw new HttpError(400, 'Invalid encrypted message');
	if (match[1] !== currentKey(sender)?.fingerprint || match[2] !== currentKey(receiver)?.fingerprint) {
		const error = new HttpError(409, 'The encryption keys changed. Please try again.');
		error.code = 'KEYS_CHANGED';
		throw error;
	}
};

module.exports = { ENVELOPE_MAX, cleanPublicJwk, fingerprintOf, currentKey, keyInfo, cleanBackup, assertEnvelope };
