const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const { SocketLimiter } = require('../src/utils/rateLimiter');
const Message = require('../src/models/message.model');

// Small, fast numbers so the test does not have to wait: burst 10, 3 per second after that, cool-down 1.5 s
const LIMITS = { messageBurst: 10, messagesPerSecond: 3, typingBurst: 5, typingPerSecond: 2, duplicateLimit: 3, duplicateWindowMs: 20000, strikeLimit: 40, strikeWindowMs: 10000, cooldownMs: 1500 };

let t, spammer, normal, other, chatSpam, chatNormal, s, n, o;
const send = (socket, chatId, message) => new Promise((resolve) => socket.emit('newMessage', { chatId, message }, resolve));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
	t = await startTestServer({ limits: LIMITS });
	[spammer, normal, other] = [await t.register('Spammer'), await t.register('Normal'), await t.register('Other')];
	chatSpam = (await t.api('POST', '/chats', { token: spammer.token, body: { userId: other.user._id } })).body.chat._id;
	chatNormal = (await t.api('POST', '/chats', { token: normal.token, body: { userId: other.user._id } })).body.chat._id;
	[s, n, o] = [await t.socketFor(spammer.token), await t.socketFor(normal.token), await t.socketFor(other.token)];
});
after(() => t.stop());

test('limiter unit: the bucket refills over time, and nothing is shared between users', () => {
	const l = new SocketLimiter({ messageBurst: 3, messagesPerSecond: 1 });
	const results = [0, 1, 2, 3].map(() => l.take('newMessage', 'u1', 1000).ok);
	assert.deepEqual(results, [true, true, true, false]);
	assert.equal(l.take('newMessage', 'u2', 1000).ok, true, 'another user has their own bucket');
	const refused = l.take('newMessage', 'u1', 1000);
	assert.ok(refused.retryAfterMs > 0 && refused.retryAfterMs <= 1000);
	assert.equal(l.take('newMessage', 'u1', 2100).ok, true, 'one token came back after a second');
	l.stop();
});

test('a script sending 1000 messages at once is slowed down, and nothing past the limit is stored', async () => {
	const started = Date.now();
	const acks = await Promise.all(Array.from({ length: 1000 }, (_, i) => send(s, chatSpam, `flood ${i}`)));
	const elapsed = (Date.now() - started) / 1000;

	const accepted = acks.filter((a) => a.ok).length;
	const refused = acks.filter((a) => !a.ok);
	// the burst, plus whatever refilled while we were busy (and a little slack)
	assert.ok(accepted >= LIMITS.messageBurst - 1, `the burst should get through (got ${accepted})`);
	assert.ok(accepted <= LIMITS.messageBurst + elapsed * LIMITS.messagesPerSecond + 3, `only ~burst + refill get through (got ${accepted} in ${elapsed}s)`);
	assert.ok(refused.length >= 980 - elapsed * 3);
	for (const r of refused) {
		assert.equal(r.ok, false);
		assert.ok(['RATE_LIMITED', 'COOLDOWN'].includes(r.code), `unexpected code ${r.code}`);
		assert.equal(typeof r.error, 'string');
		assert.ok(r.retryAfterMs > 0, 'the ack says how long to wait');
	}
	assert.equal(await Message.countDocuments({ chat: chatSpam }), accepted, 'refused messages never reach the database');
});

test('a normal user is not affected while someone else floods', async () => {
	const flood = Promise.all(Array.from({ length: 500 }, (_, i) => send(s, chatSpam, `again ${i}`)));
	const results = [];
	for (const text of ['hello', 'how are you?', 'lunch at 1?', 'ok see you', 'bye']) {
		results.push(await send(n, chatNormal, text));
		await sleep(40);
	}
	await flood;
	assert.deepEqual(results, Array(5).fill({ ok: true }));
});

test('a refused message can be sent again once the wait is over', async () => {
	const l = new SocketLimiter({ messageBurst: 1, messagesPerSecond: 20 });
	assert.equal(l.checkMessage('u', 'a', 0).ok, true);
	const refused = l.checkMessage('u', 'b', 0);
	assert.equal(refused.code, 'RATE_LIMITED');
	assert.equal(l.checkMessage('u', 'b', refused.retryAfterMs + 1).ok, true);
	l.stop();
});

test('the same text over and over is spam, even at a pace the rate limit allows', async () => {
	const acks = [];
	for (let i = 0; i < 5; i++) {
		acks.push(await send(n, chatNormal, 'buy now!!!'));
		await sleep(400); // 2.5/s: under the 3/s refill
	}
	assert.deepEqual(acks.slice(0, 3), Array(3).fill({ ok: true }));
	assert.equal(acks[3].ok, false);
	assert.equal(acks[3].code, 'SPAM_DUPLICATE');
	assert.match(acks[3].error, /already sent/);
	// different text is fine right away
	assert.deepEqual(await send(n, chatNormal, 'sorry, wrong chat'), { ok: true });
});

test('hammering after being refused earns a cool-down, which then ends', async () => {
	// the flood above already struck the spammer many times; keep going until the cool-down starts
	let ack;
	for (let i = 0; i < 200 && (ack = await send(s, chatSpam, `more ${i}`)).code !== 'COOLDOWN'; i++);
	assert.equal(ack.code, 'COOLDOWN');
	assert.match(ack.error, /Try again in/);
	assert.ok(ack.retryAfterMs > 0 && ack.retryAfterMs <= LIMITS.cooldownMs);

	await sleep(LIMITS.cooldownMs + 300);
	assert.deepEqual(await send(s, chatSpam, 'I am back, sorry'), { ok: true });
});

test('typing over the limit is dropped and the sender is told once', async () => {
	let typingSeen = 0;
	o.on('typing', () => typingSeen++);
	const told = t.waitFor(n, 'rateLimited');
	for (let i = 0; i < 60; i++) n.emit('typing', { chatId: chatNormal });
	const notice = await told;
	await sleep(300);
	assert.equal(notice.event, 'typing');
	assert.ok(notice.retryAfterMs > 0);
	assert.ok(typingSeen >= 1 && typingSeen <= LIMITS.typingBurst + 2, `got ${typingSeen} typing events`);
	// and a message still goes through; typing limits do not touch sending
	assert.deepEqual(await send(n, chatNormal, 'typing was throttled, this was not'), { ok: true });
});
