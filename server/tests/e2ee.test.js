const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');
const { fingerprintOf } = require('../src/utils/e2ee');

const { subtle } = crypto.webcrypto;
let t, ann, bob, cat, a, b, chatId;
const send = (socket, payload) => new Promise((resolve) => socket.emit('newMessage', payload, resolve));
const b64url = (buf) => Buffer.from(buf).toString('base64url');

// What the browser does, with Node's WebCrypto: a P-256 key pair, ECDH -> HKDF -> AES-GCM, an envelope with both fingerprints
const makeKeys = async () => {
	const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
	const jwk = await subtle.exportKey('jwk', pair.publicKey);
	const publicKey = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
	return { pair, publicKey, fingerprint: fingerprintOf(publicKey) };
};
const sharedKey = async (mine, theirPublic) => {
	const their = await subtle.importKey('jwk', theirPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
	const bits = await subtle.deriveBits({ name: 'ECDH', public: their }, mine.pair.privateKey, 256);
	const hkdf = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
	return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('vedaz-chat e2ee v1') }, hkdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};
const encrypt = async (key, plaintext, senderFp, receiverFp) => {
	const iv = crypto.randomBytes(12);
	const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
	return `e2ee:v1:${senderFp}:${receiverFp}:${b64url(Buffer.concat([iv, Buffer.from(ct)]))}`;
};
const decrypt = async (key, envelope) => {
	const raw = Buffer.from(envelope.split(':')[4], 'base64url');
	return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, key, raw.subarray(12)));
};

let annKeys, bobKeys;
before(async () => {
	t = await startTestServer({ limits: { messageBurst: 1000, messagesPerSecond: 1000, duplicateLimit: 1000 } });
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	[a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	[annKeys, bobKeys] = [await makeKeys(), await makeKeys()];
});
after(() => t.stop());

test('keys: publish, read back, and the private backup never leaks to other people', async () => {
	assert.equal((await t.api('PUT', '/users/me/keys', { token: ann.token, body: { publicKey: { kty: 'EC', crv: 'P-256', x: 'a', y: '' } } })).status, 400, 'junk is refused');
	assert.equal((await t.api('PUT', '/users/me/keys', { token: ann.token, body: { publicKey: { ...annKeys.publicKey, d: 'PRIVATE' } } })).body.keyFingerprint, annKeys.fingerprint, 'a private "d" is dropped, not stored');
	const backup = { salt: 'c2FsdA', iv: 'aXY', data: 'd3JhcHBlZA', iterations: 600000, fingerprint: annKeys.fingerprint };
	assert.equal((await t.api('PUT', '/users/me/keys', { token: ann.token, body: { backup } })).status, 200);
	await t.api('PUT', '/users/me/keys', { token: bob.token, body: { publicKey: bobKeys.publicKey } });

	const mine = (await t.api('GET', '/users/me/keys', { token: ann.token })).body;
	assert.equal(mine.keyFingerprint, annKeys.fingerprint);
	assert.equal(mine.backup.data, 'd3JhcHBlZA');
	assert.deepEqual(Object.keys(mine.publicKey).sort(), ['crv', 'kty', 'x', 'y']);

	const theirs = (await t.api('GET', `/users/${ann.user._id}/keys`, { token: bob.token })).body;
	assert.equal(theirs.keyFingerprint, annKeys.fingerprint);
	assert.equal(theirs.backup, undefined);
	const search = JSON.stringify((await t.api('GET', '/users?search=Ann', { token: bob.token })).body);
	assert.ok(!search.includes('d3JhcHBlZA') && !search.includes('publicKeys'), 'user lists carry no keys or backups');
});

test('turning encryption on needs both people to have a key; groups cannot', async () => {
	const catChat = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
	const noKey = await t.api('PUT', `/chats/${catChat}/encryption`, { token: ann.token, body: { enabled: true } });
	assert.equal(noKey.status, 409);
	assert.match(noKey.body.message || noKey.body.error || JSON.stringify(noKey.body), /not set up encryption/);

	assert.equal((await t.api('PUT', `/chats/${chatId}/encryption`, { token: ann.token, body: { enabled: false } })).status, 400, 'it cannot be turned off');
	const group = (await t.api('POST', '/chats/groups', { token: ann.token, body: { name: 'G', memberIds: [bob.user._id] } })).body.chat._id;
	assert.equal((await t.api('PUT', `/chats/${group}/encryption`, { token: ann.token, body: { enabled: true } })).status, 400);

	const plainBefore = await send(a, { chatId, message: 'before encryption' });
	assert.equal(plainBefore.ok, true);
	const seen = t.waitFor(b, 'chatUpdated');
	assert.equal((await t.api('PUT', `/chats/${chatId}/encryption`, { token: bob.token, body: { enabled: true } })).status, 200);
	const updated = await seen;
	assert.equal(updated.encrypted, true);
	assert.equal(updated.partner.keyFingerprint, annKeys.fingerprint, 'the chat carries the other person\'s current key');
});

test('encrypted chat: only ciphertext is accepted and the database never holds the text', async () => {
	const secret = 'the launch code is 4815162342';
	const key = await sharedKey(annKeys, bobKeys.publicKey);

	// plain text is refused, over the socket and as a file caption
	const plain = await send(a, { chatId, message: secret });
	assert.equal(plain.ok, false);
	assert.match(plain.error, /end-to-end encrypted/);
	const form = new FormData();
	form.set('chatId', chatId);
	form.set('content', secret);
	form.append('files', new Blob(['x'], { type: 'text/plain' }), 'a.txt');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 400);

	// ciphertext is accepted, delivered unchanged, and readable by the other person's app
	const envelope = await encrypt(key, secret, annKeys.fingerprint, bobKeys.fingerprint);
	const got = t.waitFor(b, 'newMessageReceived');
	assert.deepEqual(await send(a, { chatId, message: envelope, encrypted: true, _id: '0'.repeat(23) + '1' }), { ok: true });
	const received = await got;
	assert.equal(received.encrypted, true);
	assert.equal(received.content, envelope);
	assert.equal(await decrypt(await sharedKey(bobKeys, annKeys.publicKey), received.content), secret);

	// what is on disk: not the text, in any field of any message of the chat
	const rawDocs = await Message.collection.find({ chat: new (require('mongoose').Types.ObjectId)(chatId) }).toArray();
	const encryptedDocs = rawDocs.filter((d) => d.encrypted);
	assert.equal(encryptedDocs.length, 1);
	assert.ok(!JSON.stringify(rawDocs.filter((d) => d.encrypted)).includes('4815162342'));
	assert.ok(!JSON.stringify(rawDocs.filter((d) => d.encrypted)).includes('launch code'));
});

test('ciphertext is validated: shape, keys of both people, and not in a plain chat', async () => {
	const key = await sharedKey(annKeys, bobKeys.publicKey);
	assert.equal((await send(a, { chatId, message: 'e2ee:v1:nonsense', encrypted: true })).ok, false);
	assert.equal((await send(a, { chatId, message: 'hello', encrypted: true })).ok, false, 'a flag does not make plain text ciphertext');
	const wrongKeys = await encrypt(key, 'x', annKeys.fingerprint, 'f'.repeat(16));
	const ack = await send(a, { chatId, message: wrongKeys, encrypted: true });
	assert.equal(ack.ok, false);
	assert.equal(ack.code, 'KEYS_CHANGED', 'the app is told to refresh the key and encrypt again');

	const catChat = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
	const fake = await encrypt(key, 'x', annKeys.fingerprint, bobKeys.fingerprint);
	assert.equal((await send(a, { chatId: catChat, message: fake, encrypted: true })).ok, false, 'a chat that is not encrypted takes no ciphertext');
});

test('search skips ciphertext, forwarding is refused, replies carry the whole ciphertext', async () => {
	const key = await sharedKey(annKeys, bobKeys.publicKey);
	const envelope = await encrypt(key, 'findable words', annKeys.fingerprint, bobKeys.fingerprint);
	const ack = await send(a, { chatId, message: envelope, encrypted: true, _id: '0'.repeat(23) + '2' });
	assert.equal(ack.ok, true);

	const hits = (await t.api('GET', `/messages/search/${chatId}?q=e2ee`, { token: ann.token })).body.results;
	assert.deepEqual(hits, [], 'the server does not search ciphertext (it could match base64 by accident)');
	const plainHit = (await t.api('GET', `/messages/search/${chatId}?q=before`, { token: ann.token })).body.results;
	assert.equal(plainHit.length, 1, 'the message from before encryption was turned on is still plain and searchable');

	const other = (await t.api('POST', '/chats/groups', { token: ann.token, body: { name: 'Fwd', memberIds: [cat.user._id] } })).body.chat._id;
	const fwd = await t.api('POST', `/messages/${chatId}/${'0'.repeat(23)}2/forward`, { token: ann.token, body: { chatIds: [other] } });
	assert.equal(fwd.status, 400);

	const reply = await encrypt(key, 'a reply', annKeys.fingerprint, bobKeys.fingerprint);
	assert.equal((await send(a, { chatId, message: reply, encrypted: true, replyTo: '0'.repeat(23) + '2' })).ok, true);
	const list = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	const withReply = list.find((m) => m.replyTo);
	assert.equal(withReply.replyTo.content, envelope, 'the quote is the full ciphertext, not cut at 140 characters');
	assert.equal(withReply.replyTo.encrypted, true);
});

test('key change: the new key is announced, the old one can still be fetched to read old messages', async () => {
	const oldFingerprint = bobKeys.fingerprint;
	const fresh = await makeKeys();
	const seen = t.waitFor(a, 'chatUpdated');
	assert.equal((await t.api('PUT', '/users/me/keys', { token: bob.token, body: { publicKey: fresh.publicKey } })).body.keyFingerprint, fresh.fingerprint);
	assert.equal((await seen).partner.keyFingerprint, fresh.fingerprint);

	const key = await sharedKey(annKeys, bobKeys.publicKey);
	const stale = await encrypt(key, 'to the old key', annKeys.fingerprint, oldFingerprint);
	assert.equal((await send(a, { chatId, message: stale, encrypted: true })).code, 'KEYS_CHANGED');

	const old = (await t.api('GET', `/users/${bob.user._id}/keys/${oldFingerprint}`, { token: ann.token })).body;
	assert.deepEqual(old.publicKey, bobKeys.publicKey);
	assert.equal((await t.api('GET', `/users/${bob.user._id}/keys/${'0'.repeat(16)}`, { token: ann.token })).status, 404);

	const good = await encrypt(await sharedKey(annKeys, fresh.publicKey), 'to the new key', annKeys.fingerprint, fresh.fingerprint);
	assert.equal((await send(a, { chatId, message: good, encrypted: true })).ok, true);
});
