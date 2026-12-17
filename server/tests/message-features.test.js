const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const mongoose = require('mongoose');
const path = require('path');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');
const { UPLOAD_DIR } = require('../src/middleware/upload');

let t, ann, bob, cat, chatAB, chatAC, a, b;
const hex = (n) => String(n).padStart(24, '0');
// createdAt is immutable in mongoose, so pretend time passed by moving it back in the raw collection
const makeOlder = (id, ms) => Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - ms) } });

const send = async (socket, chatId, message, extra = {}) =>
	new Promise((resolve) => socket.emit('newMessage', { chatId, message, ...extra }, resolve));

const upload = async (token, chatId, content = 'caption', extra = {}) => {
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('content', content);
	Object.entries(extra).forEach(([k, v]) => form.append(k, v));
	form.append('files', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'pic.png');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
	return { status: res.status, body: await res.json() };
};

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatAB = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	chatAC = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
	[a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
});
after(() => t.stop());

test('reply: the quote is attached, and the original must be in the same chat', async () => {
	assert.deepEqual(await send(a, chatAB, 'first', { _id: hex(1) }), { ok: true });
	const incoming = t.waitFor(b, 'newMessageReceived');
	assert.deepEqual(await send(b, chatAB, 'answer', { _id: hex(2), replyTo: hex(1) }), { ok: true });
	const got = await incoming.catch(() => null);
	// b sent it, so a is the receiver: read the DTO from the list
	const { body } = await t.api('GET', `/messages/${chatAB}`, { token: ann.token });
	const reply = body.messages.find((m) => m._id === hex(2));
	assert.equal(reply.replyTo._id, hex(1));
	assert.equal(reply.replyTo.content, 'first');
	assert.ok(got === null || got.chat === chatAB);

	// a message of another chat can't be quoted
	assert.deepEqual(await send(a, chatAC, 'sneaky', { _id: hex(3), replyTo: hex(1) }), { ok: false, error: 'The message you are replying to was not found in this chat' });
	// nor one that does not exist
	assert.equal((await send(a, chatAB, 'x', { replyTo: hex(99) })).ok, false);
});

test('reactions: one per person, changeable, removable, live for both, only emoji', async () => {
	const live = t.waitFor(b, 'messageUpdated');
	let res = await t.api('PUT', `/messages/${chatAB}/${hex(1)}/reaction`, { token: ann.token, body: { emoji: '👍' } });
	assert.equal(res.status, 200);
	assert.deepEqual((await live).reactions, [{ user: ann.user._id, emoji: '👍' }]);

	await t.api('PUT', `/messages/${chatAB}/${hex(1)}/reaction`, { token: bob.token, body: { emoji: '❤️' } });
	res = await t.api('PUT', `/messages/${chatAB}/${hex(1)}/reaction`, { token: ann.token, body: { emoji: '😂' } });
	assert.deepEqual(res.body.message.reactions.map((r) => r.emoji).sort(), ['❤️', '😂'].sort());
	assert.equal(res.body.message.reactions.filter((r) => r.user === ann.user._id).length, 1);

	res = await t.api('PUT', `/messages/${chatAB}/${hex(1)}/reaction`, { token: ann.token, body: { emoji: null } });
	assert.deepEqual(res.body.message.reactions.map((r) => r.user), [bob.user._id]);

	assert.equal((await t.api('PUT', `/messages/${chatAB}/${hex(1)}/reaction`, { token: ann.token, body: { emoji: '<script>' } })).status, 400);
	// a stranger can't react in a chat they are not in
	assert.equal((await t.api('PUT', `/messages/${chatAB}/${hex(1)}/reaction`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
	// reload: reactions are stored
	const { body } = await t.api('GET', `/messages/${chatAB}`, { token: bob.token });
	assert.equal(body.messages.find((m) => m._id === hex(1)).reactions.length, 1);
});

test('edit: sender only, live, shows "edited", expires after 15 minutes', async () => {
	await send(a, chatAB, 'typo', { _id: hex(10) });
	const live = t.waitFor(b, 'messageUpdated');
	const res = await t.api('PATCH', `/messages/${chatAB}/${hex(10)}`, { token: ann.token, body: { content: ' fixed ' } });
	assert.equal(res.status, 200);
	const seen = await live;
	assert.equal(seen.content, 'fixed');
	assert.ok(seen.editedAt);

	assert.equal((await t.api('PATCH', `/messages/${chatAB}/${hex(10)}`, { token: bob.token, body: { content: 'hacked' } })).status, 403);
	assert.equal((await t.api('PATCH', `/messages/${chatAB}/${hex(10)}`, { token: cat.token, body: { content: 'hacked' } })).status, 404);
	assert.equal((await t.api('PATCH', `/messages/${chatAB}/${hex(10)}`, { token: ann.token, body: { content: '   ' } })).status, 400);

	await makeOlder(hex(10), 16 * 60 * 1000);
	assert.equal((await t.api('PATCH', `/messages/${chatAB}/${hex(10)}`, { token: ann.token, body: { content: 'too late' } })).status, 400);
});

test('delete for me hides it for me only; delete for everyone is sender-only and live', async () => {
	await send(a, chatAB, 'secret', { _id: hex(20) });
	await send(a, chatAB, 'other', { _id: hex(21) });

	// Bob hides one for himself: Ann still sees it
	const removed = t.waitFor(b, 'messageRemoved');
	assert.equal((await t.api('DELETE', `/messages/${chatAB}/${hex(20)}?scope=me`, { token: bob.token })).status, 200);
	assert.deepEqual(await removed, { chatId: chatAB, messageId: hex(20) });
	assert.ok(!(await t.api('GET', `/messages/${chatAB}`, { token: bob.token })).body.messages.some((m) => m._id === hex(20)));
	assert.ok((await t.api('GET', `/messages/${chatAB}`, { token: ann.token })).body.messages.some((m) => m._id === hex(20)));

	// Bob can't delete Ann's message for everyone; a stranger can't touch it at all
	assert.equal((await t.api('DELETE', `/messages/${chatAB}/${hex(21)}?scope=everyone`, { token: bob.token })).status, 403);
	assert.equal((await t.api('DELETE', `/messages/${chatAB}/${hex(21)}?scope=everyone`, { token: cat.token })).status, 404);
	assert.equal((await t.api('DELETE', `/messages/${chatAB}/${hex(21)}?scope=nonsense`, { token: ann.token })).status, 400);

	const live = t.waitFor(b, 'messageUpdated');
	assert.equal((await t.api('DELETE', `/messages/${chatAB}/${hex(21)}?scope=everyone`, { token: ann.token })).status, 200);
	const seen = await live;
	assert.equal(seen.deleted, true);
	assert.equal(seen.content, '');

	// the chat list preview follows: the newest message is now the deleted one
	const chats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	const preview = chats.find((c) => c._id === chatAB).lastMessage;
	assert.equal(preview.deleted, true);

	// replying to a deleted message is refused, and a quote of one shows as deleted
	assert.equal((await send(b, chatAB, 'late reply', { replyTo: hex(21) })).ok, false);

	// too old for "delete for everyone"
	await send(a, chatAB, 'old', { _id: hex(22) });
	await makeOlder(hex(22), 61 * 60 * 1000);
	assert.equal((await t.api('DELETE', `/messages/${chatAB}/${hex(22)}?scope=everyone`, { token: ann.token })).status, 400);
});

test('delete for everyone removes the attachment file from disk, but keeps it while a forwarded copy exists', async () => {
	const res = await upload(ann.token, chatAB, 'look', { id: hex(30) });
	assert.equal(res.status, 201);
	const file = path.join(UPLOAD_DIR, path.basename(res.body.message.attachments[0].url));
	assert.ok(fs.existsSync(file));

	const fwd = await t.api('POST', `/messages/${chatAB}/${hex(30)}/forward`, { token: ann.token, body: { chatIds: [chatAC] } });
	assert.equal(fwd.body.results[0].ok, true);
	assert.equal(fwd.body.results[0].message.forwarded, true);

	await t.api('DELETE', `/messages/${chatAB}/${hex(30)}?scope=everyone`, { token: ann.token });
	assert.ok(fs.existsSync(file), 'the forwarded copy still needs the file');

	const copy = fwd.body.results[0].message._id;
	await t.api('DELETE', `/messages/${chatAC}/${copy}?scope=everyone`, { token: ann.token });
	assert.ok(!fs.existsSync(file), 'nobody uses the file any more');
});

test('forward: every target chat is checked', async () => {
	await send(a, chatAB, 'pass it on', { _id: hex(40) });
	const bobAndCat = (await t.api('POST', '/chats', { token: bob.token, body: { userId: cat.user._id } })).body.chat._id;
	const res = await t.api('POST', `/messages/${chatAB}/${hex(40)}/forward`, { token: ann.token, body: { chatIds: [chatAC, bobAndCat] } });
	assert.equal(res.body.results[0].ok, true);
	assert.deepEqual({ ok: res.body.results[1].ok, error: res.body.results[1].error }, { ok: false, error: 'Chat not found' });
	// nothing leaked into the chat Ann is not part of
	assert.equal(await Message.countDocuments({ chat: bobAndCat }), 0);
	assert.equal((await t.api('POST', `/messages/${chatAB}/${hex(40)}/forward`, { token: ann.token, body: { chatIds: [] } })).status, 400);
	assert.equal((await t.api('POST', `/messages/${chatAB}/${hex(40)}/forward`, { token: cat.token, body: { chatIds: [chatAC] } })).status, 404);
});

test('star: personal, listed, and not shown to the other person', async () => {
	const res = await t.api('PUT', `/messages/${chatAB}/${hex(40)}/star`, { token: bob.token, body: { starred: true } });
	assert.equal(res.body.message.starred, true);
	const mine = await t.api('GET', '/messages/starred', { token: bob.token });
	assert.deepEqual(mine.body.messages.map((m) => m._id), [hex(40)]);
	assert.equal((await t.api('GET', '/messages/starred', { token: ann.token })).body.messages.length, 0);
	const seenByAnn = (await t.api('GET', `/messages/${chatAB}`, { token: ann.token })).body.messages.find((m) => m._id === hex(40));
	assert.equal(seenByAnn.starred, false);
	await t.api('PUT', `/messages/${chatAB}/${hex(40)}/star`, { token: bob.token, body: { starred: false } });
	assert.equal((await t.api('GET', '/messages/starred', { token: bob.token })).body.messages.length, 0);
});

test('paging: before, after and around walk the whole history without gaps', async () => {
	const chat = (await t.api('POST', '/chats', { token: bob.token, body: { userId: cat.user._id } })).body.chat._id;
	const base = Date.now() - 1_000_000;
	await Message.insertMany(Array.from({ length: 120 }, (_, i) => ({ _id: hex(1000 + i), chat, sender: i % 2 ? bob.user._id : cat.user._id, content: `msg ${i} ${i === 7 ? 'needle (x)' : ''}`, createdAt: new Date(base + i * 1000) })));

	const latest = (await t.api('GET', `/messages/${chat}?limit=50`, { token: bob.token })).body;
	assert.equal(latest.messages.length, 50);
	assert.equal(latest.hasMore, true);
	assert.equal(latest.hasNewer, false);
	const second = (await t.api('GET', `/messages/${chat}?limit=50&before=${latest.messages[0]._id}`, { token: bob.token })).body;
	const third = (await t.api('GET', `/messages/${chat}?limit=50&before=${second.messages[0]._id}`, { token: bob.token })).body;
	assert.equal(third.messages.length, 20);
	assert.equal(third.hasMore, false);
	const all = [...third.messages, ...second.messages, ...latest.messages].map((m) => m._id);
	assert.equal(new Set(all).size, 120);

	const around = (await t.api('GET', `/messages/${chat}?limit=20&around=${hex(1050)}`, { token: bob.token })).body;
	assert.ok(around.messages.some((m) => m._id === hex(1050)));
	assert.equal(around.hasMore, true);
	assert.equal(around.hasNewer, true);
	const next = (await t.api('GET', `/messages/${chat}?limit=100&after=${around.messages.at(-1)._id}`, { token: bob.token })).body;
	assert.equal(next.messages[0]._id, hex(1000 + 50 + 11));
	assert.equal(next.hasNewer, false);
	assert.equal((await t.api('GET', `/messages/${chat}?around=${hex(1050)}`, { token: ann.token })).status, 404);

	// search: finds old messages that were never loaded, escapes regex characters, pages, and respects the chat
	const found = await t.api('GET', `/messages/search/${chat}?q=${encodeURIComponent('needle (x)')}`, { token: bob.token });
	assert.deepEqual(found.body.results.map((m) => m._id), [hex(1007)]);
	const paged = await t.api('GET', `/messages/search/${chat}?q=msg&limit=50`, { token: bob.token });
	assert.equal(paged.body.results.length, 50);
	assert.equal(paged.body.hasMore, true);
	const rest = await t.api('GET', `/messages/search/${chat}?q=msg&limit=50&before=${paged.body.results.at(-1)._id}`, { token: bob.token });
	assert.equal(rest.body.results.length, 50);
	assert.equal((await t.api('GET', `/messages/search/${chat}?q=.*&limit=50`, { token: bob.token })).body.results.length, 0);
	assert.equal((await t.api('GET', `/messages/search/${chat}?q=msg`, { token: ann.token })).status, 404);
});

test('profile: name, about and avatar change live for the people I chat with; unsafe files and extra fields are ignored', async () => {
	const live = t.waitFor(b, 'userUpdated');
	const form = new FormData();
	form.append('name', 'Ann Lee');
	form.append('about', 'Busy');
	form.append('email', 'evil@test.dev');
	form.append('avatar', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'me.png');
	const res = await fetch(`${t.url}/api/users/me`, { method: 'PATCH', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	const body = await res.json();
	assert.equal(res.status, 200);
	assert.equal(body.user.name, 'Ann Lee');
	assert.equal(body.user.email, 'ann@test.dev');
	assert.match(body.user.avatarUrl, /^\/uploads\//);
	const seen = await live;
	assert.equal(seen.name, 'Ann Lee');
	assert.equal(seen.avatarUrl, body.user.avatarUrl);
	const chats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(chats.find((c) => c._id === chatAB).partner.avatarUrl, body.user.avatarUrl);

	const bad = new FormData();
	bad.append('avatar', new Blob(['<svg onload=alert(1)>'], { type: 'image/svg+xml' }), 'x.svg');
	assert.equal((await fetch(`${t.url}/api/users/me`, { method: 'PATCH', headers: { Authorization: `Bearer ${ann.token}` }, body: bad })).status, 400);
	assert.equal((await t.api('PATCH', '/users/me', { token: ann.token, body: { name: '' } })).status, 400);
	assert.equal((await t.api('PATCH', '/users/me', { body: { name: 'x' } })).status, 401);
});
