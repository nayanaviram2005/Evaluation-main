const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, dan, group, a, b, c;
const send = (socket, chatId, message, extra = {}) => new Promise((resolve) => socket.emit('newMessage', { chatId, message, ...extra }, resolve));
const hex = (n) => String(n).padStart(24, '0');
const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms));

before(async () => {
	t = await startTestServer();
	[ann, bob, cat, dan] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat'), await t.register('Dan')];
	[a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];
});
after(() => t.stop());

test('creating a group: needs a name and real people; members get it live with a system message', async () => {
	assert.equal((await t.api('POST', '/chats/groups', { token: ann.token, body: { name: '', memberIds: [bob.user._id] } })).status, 400);
	assert.equal((await t.api('POST', '/chats/groups', { token: ann.token, body: { name: 'Team', memberIds: [] } })).status, 400);
	assert.equal((await t.api('POST', '/chats/groups', { token: ann.token, body: { name: 'Team', memberIds: [hex(5)] } })).status, 404);
	assert.equal((await t.api('POST', '/chats/groups', { token: ann.token, body: { name: 'Team', memberIds: ['nope'] } })).status, 400);

	const seenByBob = t.waitFor(b, 'chatUpdated');
	const res = await t.api('POST', '/chats/groups', { token: ann.token, body: { name: '  Team  ', memberIds: [bob.user._id, cat.user._id, ann.user._id] } });
	assert.equal(res.status, 201);
	group = res.body.chat;
	assert.equal(group.isGroup, true);
	assert.equal(group.name, 'Team');
	assert.deepEqual(group.admins, [ann.user._id]);
	assert.equal(group.members.length, 3);
	assert.equal((await seenByBob).name, 'Team');

	const list = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((x) => x._id === group._id);
	assert.equal(list.lastMessage.type, 'system');
	assert.match(list.lastMessage.content, /Ann created the group/);
	assert.equal(list.unreadCount, 0, 'a system notice is not an unread message');
});

test('a group message reaches every member, and a stranger cannot read or write to it', async () => {
	const [gotB, gotC] = [t.waitFor(b, 'newMessageReceived'), t.waitFor(c, 'newMessageReceived')];
	assert.deepEqual(await send(a, group._id, 'hi team', { _id: hex(1) }), { ok: true });
	assert.equal((await gotB).content, 'hi team');
	assert.equal((await gotC).sender, ann.user._id);

	const stranger = await t.socketFor(dan.token);
	assert.equal((await send(stranger, group._id, 'let me in')).ok, false);
	assert.equal((await t.api('GET', `/messages/${group._id}`, { token: dan.token })).status, 404);
	assert.equal((await t.api('GET', `/chats/${group._id}`, { token: dan.token })).status, 404);
	const unread = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((x) => x._id === group._id).unreadCount;
	assert.equal(unread, 1);
});

test('group ticks: delivered when everyone has it, read only when everyone has read it', async () => {
	const status = () => t.waitFor(a, 'messages_status', 1500).catch(() => null);

	let heard = status();
	b.emit('message_delivered', { chatId: group._id, messageIds: [hex(1)] });
	assert.equal(await heard, null, 'one of two people has it: still "sent"');

	heard = status();
	c.emit('message_delivered', { chatId: group._id, messageIds: [hex(1)] });
	assert.equal((await heard).status, 'delivered');

	heard = status();
	b.emit('messages_read', { chatId: group._id, messageIds: [hex(1)] });
	assert.equal(await heard, null, 'Cat has not read it yet: still "delivered"');
	assert.equal((await t.api('GET', `/messages/${group._id}`, { token: ann.token })).body.messages.find((m) => m._id === hex(1)).status, 'delivered');

	heard = status();
	c.emit('messages_read', { chatId: group._id, messageIds: [hex(1)] });
	assert.equal((await heard).status, 'read');

	// the unread badge follows each person's own reading
	assert.equal((await t.api('GET', '/chats', { token: bob.token })).body.chats.find((x) => x._id === group._id).unreadCount, 0);
});

test('typing in a group goes to everyone else', async () => {
	const [onB, onC] = [t.waitFor(b, 'typing'), t.waitFor(c, 'typing')];
	a.emit('typing', { chatId: group._id });
	assert.equal((await onB).senderId, ann.user._id);
	assert.equal((await onC).chatId, group._id);
});

test('admins: only they rename and add; adding and removing are announced; a removed person loses access', async () => {
	assert.equal((await t.api('PATCH', `/chats/${group._id}`, { token: bob.token, body: { name: 'Hijack' } })).status, 403);
	assert.equal((await t.api('POST', `/chats/${group._id}/members`, { token: bob.token, body: { userIds: [dan.user._id] } })).status, 403);

	assert.equal((await t.api('PATCH', `/chats/${group._id}`, { token: ann.token, body: { name: 'Crew' } })).status, 200);
	const joined = t.waitFor(a, 'newMessageReceived');
	assert.equal((await t.api('POST', `/chats/${group._id}/members`, { token: ann.token, body: { userIds: [dan.user._id] } })).status, 200);
	assert.equal((await joined).content, 'Ann added Dan');
	assert.equal((await t.api('POST', `/chats/${group._id}/members`, { token: ann.token, body: { userIds: [dan.user._id] } })).status, 400);
	assert.equal((await t.api('GET', `/chats/${group._id}`, { token: dan.token })).body.chat.members.length, 4);

	// Bob (not an admin) can't remove Cat, an admin can remove Dan, and Dan is told
	assert.equal((await t.api('DELETE', `/chats/${group._id}/members/${cat.user._id}`, { token: bob.token })).status, 403);
	const dan2 = await t.socketFor(dan.token);
	const removed = t.waitFor(dan2, 'chatRemoved');
	assert.equal((await t.api('DELETE', `/chats/${group._id}/members/${dan.user._id}`, { token: ann.token })).status, 200);
	assert.equal((await removed).chatId, group._id);
	assert.equal((await t.api('GET', `/messages/${group._id}`, { token: dan.token })).status, 404);
	assert.equal((await send(dan2, group._id, 'still here?')).ok, false);
});

test('admin rights: make and remove admins, never leave a group without one, leaving hands the group over', async () => {
	assert.equal((await t.api('PUT', `/chats/${group._id}/admins/${bob.user._id}`, { token: cat.token, body: { admin: true } })).status, 403);
	assert.equal((await t.api('PUT', `/chats/${group._id}/admins/${ann.user._id}`, { token: ann.token, body: { admin: false } })).status, 400);
	assert.equal((await t.api('PUT', `/chats/${group._id}/admins/${dan.user._id}`, { token: ann.token, body: { admin: true } })).status, 404);

	await t.api('PUT', `/chats/${group._id}/admins/${bob.user._id}`, { token: ann.token, body: { admin: true } });
	assert.deepEqual((await t.api('GET', `/chats/${group._id}`, { token: cat.token })).body.chat.admins.sort(), [ann.user._id, bob.user._id].sort());
	assert.equal((await t.api('PUT', `/chats/${group._id}/admins/${bob.user._id}`, { token: ann.token, body: { admin: false } })).status, 200);

	// Ann is the only admin and leaves: someone else takes over
	assert.equal((await t.api('DELETE', `/chats/${group._id}/members/${ann.user._id}`, { token: ann.token })).status, 200);
	const after = (await t.api('GET', `/chats/${group._id}`, { token: bob.token })).body.chat;
	assert.equal(after.members.length, 2);
	assert.equal(after.admins.length, 1);
	assert.ok(after.members.some((m) => m._id === after.admins[0]));
	const last = (await t.api('GET', `/messages/${group._id}`, { token: bob.token })).body.messages.at(-1);
	assert.equal(last.type, 'system');
	assert.equal(last.content, 'Ann left');
});

test('direct chats still work next to groups, and a group cannot be opened as a direct chat', async () => {
	const direct = await t.api('POST', '/chats', { token: bob.token, body: { userId: cat.user._id } });
	assert.equal(direct.body.chat.isGroup, false);
	assert.equal(direct.body.chat.partner._id, cat.user._id);
	assert.equal((await t.api('PATCH', `/chats/${direct.body.chat._id}`, { token: bob.token, body: { name: 'x' } })).status, 400);
	assert.equal((await t.api('POST', `/chats/${direct.body.chat._id}/members`, { token: bob.token, body: { userIds: [dan.user._id] } })).status, 400);
});

test('pin, mute and archive are mine alone, persist, and sync live to my other apps', async () => {
	const chat = (await t.api('POST', '/chats', { token: bob.token, body: { userId: cat.user._id } })).body.chat._id;
	const b2 = await t.socketFor(bob.token); // Bob's second app
	const live = t.waitFor(b2, 'chatSettings');
	const res = await t.api('PUT', `/chats/${chat}/settings`, { token: bob.token, body: { pinned: true, muted: true } });
	assert.deepEqual(res.body.settings, { pinned: true, muted: true, archived: false });
	assert.deepEqual(await live, { chatId: chat, pinned: true, muted: true, archived: false });

	const bobsList = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((x) => x._id === chat);
	assert.deepEqual(bobsList.settings, { pinned: true, muted: true, archived: false });
	const catsList = (await t.api('GET', '/chats', { token: cat.token })).body.chats.find((x) => x._id === chat);
	assert.deepEqual(catsList.settings, { pinned: false, muted: false, archived: false });

	await t.api('PUT', `/chats/${chat}/settings`, { token: bob.token, body: { archived: true, pinned: false } });
	assert.deepEqual((await t.api('GET', `/chats/${chat}`, { token: bob.token })).body.chat.settings, { pinned: false, muted: true, archived: true });

	assert.equal((await t.api('PUT', `/chats/${chat}/settings`, { token: bob.token, body: { pinned: 'yes' } })).status, 400);
	assert.equal((await t.api('PUT', `/chats/${chat}/settings`, { token: bob.token, body: {} })).status, 400);
	assert.equal((await t.api('PUT', `/chats/${chat}/settings`, { token: dan.token, body: { pinned: true } })).status, 404);
	await tick(0);
});
