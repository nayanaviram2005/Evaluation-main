// Two real server processes, one MongoDB, one Redis. Runs only when REDIS_URL is set, e.g.
//   REDIS_URL=redis://127.0.0.1:6379 npm test -w server
// (docker compose --profile scale up redis  starts one on localhost:6379)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { io: connect } = require('socket.io-client');

const REDIS_URL = process.env.REDIS_URL;
const skip = REDIS_URL ? false : 'set REDIS_URL to run the multi-instance test';
const entry = path.join(__dirname, '..', 'src', 'index.js');

let mongod, children = [], sockets = [];

const startInstance = (port) =>
	new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [entry], {
			env: { ...process.env, PORT: String(port), MONGO_URI: mongod.getUri(), REDIS_URL, JWT_SECRET: 'test-secret', PRESENCE_GRACE_MS: '200', NODE_ENV: 'test' },
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		children.push(child);
		let out = '';
		const timer = setTimeout(() => reject(new Error(`instance on ${port} did not start:\n${out}`)), 20000);
		const onData = (d) => {
			out += d;
			if (out.includes('listening on')) {
				clearTimeout(timer);
				resolve(`http://localhost:${port}`);
			}
		};
		child.stdout.on('data', onData);
		child.stderr.on('data', onData);
		child.on('exit', (code) => reject(new Error(`instance on ${port} exited (${code}):\n${out}`)));
	});

const waitFor = (socket, event, ms = 4000) =>
	new Promise((resolve, reject) => {
		const t = setTimeout(() => reject(new Error(`timed out waiting for "${event}"`)), ms);
		socket.once(event, (d) => {
			clearTimeout(t);
			resolve(d);
		});
	});

let urlA, urlB;
const api = async (base, method, route, { token, body } = {}) => {
	const res = await fetch(`${base}/api${route}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
	return { status: res.status, body: await res.json() };
};

before(async () => {
	if (skip) return;
	mongod = await MongoMemoryServer.create();
	[urlA, urlB] = await Promise.all([startInstance(5961), startInstance(5962)]);
});
after(async () => {
	sockets.forEach((s) => s.close());
	children.forEach((c) => c.removeAllListeners('exit') && c.kill());
	await mongod?.stop();
});

test('users on different instances: messages, ticks, typing and presence cross over', { skip }, async () => {
	const reg = async (base, name) => (await api(base, 'POST', '/auth/register', { body: { name, email: `${name.toLowerCase()}@scale.dev`, password: 'password123' } })).body;
	const [ann, bob] = [await reg(urlA, 'Ann'), await reg(urlB, 'Bob')]; // one account per instance, same database
	const sock = (base, token) =>
		new Promise((resolve, reject) => {
			const s = connect(base, { auth: { token }, transports: ['websocket'], reconnection: false });
			sockets.push(s);
			s.on('connect', () => resolve(s));
			s.on('connect_error', reject);
		});

	const bobSocket = await sock(urlB, bob.token);
	const sawAnnOnline = new Promise((resolve) => bobSocket.on('isOnline', (e) => e.userId === ann.user._id && e.online && resolve(e)));
	const chat = (await api(urlA, 'POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat;
	const annSocket = await sock(urlA, ann.token); // connected to instance A, Bob is on instance B

	await sawAnnOnline;
	const fromB = (await api(urlB, 'GET', '/chats', { token: bob.token })).body.chats.find((c) => c._id === chat._id);
	assert.equal(fromB.partner.online, true, 'instance B sees that Ann is connected to instance A');
	const fromA = (await api(urlA, 'GET', '/chats', { token: ann.token })).body.chats.find((c) => c._id === chat._id);
	assert.equal(fromA.partner.online, true, 'and the other way round');

	const got = waitFor(bobSocket, 'newMessageReceived');
	const ack = await new Promise((r) => annSocket.emit('newMessage', { chatId: chat._id, message: 'across the proxy' }, r));
	assert.deepEqual(ack, { ok: true });
	assert.equal((await got).content, 'across the proxy');

	const typing = waitFor(bobSocket, 'typing');
	annSocket.emit('typing', { chatId: chat._id });
	assert.equal((await typing).senderId, ann.user._id);

	const status = waitFor(annSocket, 'messages_status');
	bobSocket.emit('messages_read', { chatId: chat._id, messageIds: [(await api(urlB, 'GET', `/messages/${chat._id}`, { token: bob.token })).body.messages[0]._id] });
	assert.equal((await status).status, 'read', 'the read tick travels from instance B back to Ann on instance A');

	const wentOffline = new Promise((resolve) => bobSocket.on('isOnline', (e) => e.userId === ann.user._id && !e.online && resolve(e)));
	annSocket.close();
	await wentOffline;
});

test('a person with apps on both instances stays online until the last one closes', { skip }, async () => {
	const login = async (base) => (await api(base, 'POST', '/auth/login', { body: { email: 'ann@scale.dev', password: 'password123' } })).body;
	const ann = await login(urlA);
	const bob = await login(urlB);
	const open = (base, token) =>
		new Promise((resolve, reject) => {
			const s = connect(base, { auth: { token }, transports: ['websocket'], reconnection: false });
			sockets.push(s);
			s.on('connect', () => resolve(s));
			s.on('connect_error', reject);
		});
	const [phone, laptop, watcher] = [await open(urlA, ann.token), await open(urlB, ann.token), await open(urlA, bob.token)];
	let offline = false;
	watcher.on('isOnline', (e) => e.userId === ann.user._id && !e.online && (offline = true));

	phone.close();
	await new Promise((r) => setTimeout(r, 800));
	assert.equal(offline, false, 'the laptop on the other instance keeps Ann online');
	laptop.close();
	await new Promise((r) => setTimeout(r, 800));
	assert.equal(offline, true);
});
