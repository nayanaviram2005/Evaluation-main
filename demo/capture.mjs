import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'https://evaluation-main-ibmx.onrender.com';
const OUT = path.join(process.cwd(), 'public', 'frames');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const TAG = process.env.TAG || '';
const PASSWORD = process.env.DEMO_PASSWORD;
if (!PASSWORD) throw new Error('Set DEMO_PASSWORD to any password (8+ chars); it is used for the throwaway demo accounts');
const USERS = { asha: ['Asha Rao', `demo-asha${TAG}@example.test`], ben: ['Ben Carter', `demo-ben${TAG}@example.test`], chitra: ['Chitra Nair', `demo-chitra${TAG}@example.test`] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scenes = [];
let current = null;
let n = 0;

const scene = (id, caption, sub, layout = 'single') => (current = { id, caption, sub, layout, frames: [] }) && scenes.push(current);
// one frame: single page, or two pages (a, b) for the split view
const shot = async (a, b, hold = 1.1) => {
	const name = `${String(++n).padStart(3, '0')}`;
	const frame = { hold };
	await Promise.all([
		a && a.screenshot({ path: path.join(OUT, `${name}-a.png`) }).then(() => (frame.a = `frames/${name}-a.png`)),
		b && b.screenshot({ path: path.join(OUT, `${name}-b.png`) }).then(() => (frame.b = `frames/${name}-b.png`)),
	]);
	current.frames.push(frame);
};

const api = async (method, p, { token, body } = {}) => {
	const r = await fetch(BASE + '/api' + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
	return { status: r.status, body: await r.json() };
};
const ensureUser = async ([name, email]) => {
	let r = await api('POST', '/auth/register', { body: { name, email, password: PASSWORD } });
	if (r.status >= 400) r = await api('POST', '/auth/login', { body: { email, password: PASSWORD } });
	return r.body;
};

const find = async (page, selector, text) => {
	for (let i = 0; i < 20; i++) {
		const h = await page.evaluateHandle((sel, t) => [...document.querySelectorAll(sel)].find((e) => !t || (e.textContent || '').trim().includes(t) || (e.getAttribute('aria-label') || '').includes(t)) || null, selector, text);
		const el = h.asElement();
		if (el) return el;
		await sleep(250);
	}
	throw new Error(`not found: ${selector} ${text ?? ''}`);
};
const press = (el) => el.evaluate((e) => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) e.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true })); });
const click = async (page, selector, text, { hover = false, expect = null } = {}) => {
	for (let attempt = 0; attempt < 4; attempt++) {
		const el = await find(page, selector, text);
		await el.evaluate((e) => e.scrollIntoView({ block: 'center' }));
		if (hover) await el.hover().catch(() => {});
		await sleep(250);
		try { await el.click(); } catch { await sleep(500); await press(el); }
		await sleep(500);
		if (!expect) return;
		if (await page.$(expect)) return;
		await sleep(700);
	}
	throw new Error('did not open: ' + (expect || selector) + ' ' + (text ?? ''));
};
const typeSlow = async (page, text, { shotWith, chunk = 8, hold = 0.45 } = {}) => {
	for (let i = 0; i < text.length; i += chunk) {
		await page.keyboard.type(text.slice(i, i + chunk), { delay: 25 });
		if (shotWith) {
			await sleep(350);
			await shotWith(hold);
		}
	}
};
const login = async (page, who, token) => {
	await page.goto(BASE + '/signin', { waitUntil: 'networkidle2' });
	await page.evaluate((t) => localStorage.setItem('vedaz-chat-token', t), token);
	await page.goto(BASE + '/chats', { waitUntil: 'networkidle2' });
	await sleep(2500); // end-to-end keys are made on first load
};

const main = async () => {
	const accounts = {};
	for (const [k, v] of Object.entries(USERS)) accounts[k] = await ensureUser(v);
	console.log('accounts ready');

	const browser = await puppeteer.launch({
		executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
		headless: true,
		args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
		defaultViewport: null,
	});
	const mk = async (w = 1280, h = 720, mobile = false) => {
		const ctx = await browser.createBrowserContext();
		await ctx.overridePermissions(BASE, ['microphone', 'notifications']).catch(() => {});
		const page = await ctx.newPage();
		await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
		return page;
	};
	const A = await mk();
	const B = await mk();

	// 1. Sign in (real UI)
	scene('signin', 'Sign in', 'Accounts, JWT login, persistent session');
	await A.goto(BASE + '/signin', { waitUntil: 'networkidle2' });
	await shot(A, null, 1.6);
	await click(A, 'input[type=email]');
	await A.keyboard.type(USERS.asha[1], { delay: 20 });
	await click(A, 'input[type=password]');
	await A.keyboard.type(PASSWORD, { delay: 20 });
	await shot(A, null, 1.0);
	await click(A, 'button[type=submit]', 'Sign In');
	await A.waitForSelector('[aria-label="New chat"]', { timeout: 30000 });
	await sleep(2500);
	await shot(A, null, 1.4);
	await login(B, 'ben', accounts.ben.token);

	// 2. Start a chat
	scene('newchat', 'Find people and start a chat', 'Search by name or email');
	await click(A, 'button', 'New chat');
	await sleep(600);
	await shot(A, null, 1.0);
	await A.keyboard.type(USERS.ben[1], { delay: 35 });
	await sleep(900);
	await shot(A, null, 1.1);
	await click(A, '[role=dialog] li button');
	await sleep(1500);
	await shot(A, null, 1.0);
	// Ben opens the chat with Asha
	await sleep(800);
	await B.goto(BASE + '/chats', { waitUntil: 'networkidle2' });
	await sleep(1500);
	await click(B, 'button', 'Asha Rao');
	await sleep(1000);

	// 3. Real-time messaging
	scene('live', 'Real-time messaging between two users', 'Typing indicator, instant delivery, sent / delivered / read ticks', 'split');
	await shot(A, B, 1.0);
	await click(A, 'textarea, input[placeholder="Type a message"]');
	await typeSlow(A, 'Hey Ben! Are we still on for tomorrow?', { chunk: 10, shotWith: (h) => shot(A, B, h) });
	await A.keyboard.press('Enter');
	await sleep(1200);
	await shot(A, B, 1.5);
	await click(B, 'textarea, input[placeholder="Type a message"]');
	await typeSlow(B, 'Yes! 10 am works for me.', { chunk: 8, shotWith: (h) => shot(A, B, h) });
	await B.keyboard.press('Enter');
	await sleep(1200);
	await shot(A, B, 1.6);

	// 4. Reactions, reply, emoji picker
	scene('actions', 'Reactions, replies and emoji', 'React to a message, quote it in a reply, pick any emoji', 'split');
	await click(B, '[aria-label="Message options"]', null, { hover: true, expect: '[role=menu]' });
	await sleep(500);
	await shot(A, B, 1.2);
	await click(B, 'button', 'React 👍');
	await B.keyboard.press('Escape');
	await sleep(1200);
	await shot(A, B, 1.5);
	await click(A, '[aria-label="Message options"]', null, { hover: true, expect: '[role=menu]' });
	await click(A, '[role=menuitem]', 'Reply');
	await sleep(500);
	await shot(A, B, 1.0);
	await A.keyboard.type('Great, see the plan here: https://example.com/plan', { delay: 15 });
	await click(A, 'button', 'Emoji');
	await sleep(500);
	await shot(A, B, 1.2);
	await click(A, '[role=dialog] button[aria-label="🙌"], [role=dialog] button[aria-label="😀"]');
	await sleep(400);
	await shot(A, B, 1.0);
	await A.keyboard.press('Enter');
	await sleep(1300);
	await shot(A, B, 1.8);

	// 5. Voice message
	scene('voice', 'Voice messages', 'Record in the browser, waveform player, seek and speed', 'split');
	try {
		await click(A, 'button', 'Record voice message');
		await sleep(1800);
		await shot(A, B, 1.0);
		await sleep(1500);
		await shot(A, B, 1.0);
		await click(A, 'button', 'Send voice message');
		await sleep(3500);
		await shot(A, B, 2.0);
	} catch (e) {
		console.log('voice scene skipped:', e.message);
		scenes.pop();
	}

	// 8. Chat list tools: pin / mute / archive, search, starred
	scene('manage', 'Organise your chats', 'Pin, mute, archive, search in a chat, starred messages', 'single');
	await A.goto(BASE + '/chats', { waitUntil: 'networkidle2' });
	await sleep(2000);
	await click(A, '[aria-label^="Options for"]', 'Ben Carter', { hover: true, expect: '[role=menu]' });
	await sleep(500);
	await shot(A, null, 1.6);
	await click(A, '[role=menuitem]', 'Pin');
	await sleep(800);
	await shot(A, null, 1.2);
	await click(A, 'button', 'Ben Carter').catch(() => {});
	await sleep(1500);
	await click(A, '[aria-label="Search in this chat"]');
	await sleep(400);
	await A.keyboard.type('tomorrow', { delay: 60 });
	await sleep(1500);
	await shot(A, null, 1.8);
	await A.keyboard.press('Escape');

	// 6. End-to-end encryption
	scene('e2ee', 'End-to-end encryption', 'Messages are encrypted in the browser; the server stores only ciphertext', 'split');
	await click(A, 'button', 'Encryption');
	await sleep(700);
	await shot(A, null, 1.8);
	await click(A, 'button', 'Turn on encryption');
	await sleep(1500);
	await shot(A, null, 1.6);
	await A.keyboard.press('Escape');
	await sleep(600);
	await click(A, 'textarea, input[placeholder="Type a message"]');
	await typeSlow(A, 'the vault code is 4815162342', { chunk: 14, shotWith: (h) => shot(A, B, h) });
	await A.keyboard.press('Enter');
	await sleep(1500);
	await shot(A, B, 2.0);
	// what the database holds
	const proof = await A.evaluate(async (base) => {
		const token = localStorage.getItem('vedaz-chat-token');
		const chats = (await (await fetch(base + '/api/chats', { headers: { Authorization: 'Bearer ' + token } })).json()).chats;
		const msgs = (await (await fetch(base + '/api/messages/' + chats[0]._id, { headers: { Authorization: 'Bearer ' + token } })).json()).messages;
		const last = msgs[msgs.length - 1];
		return { content: last.content, encrypted: last.encrypted, id: last._id };
	}, BASE);
	const P = await mk();
	await P.setContent(`<body style="margin:0;background:#0b1020;color:#d6e2ff;font-family:Consolas,monospace;display:flex;align-items:center;justify-content:center;height:100vh"><div style="width:1100px"><div style="color:#8ab4ff;font-size:22px;margin-bottom:18px">What the server's database stores for that message</div><pre style="background:#111830;border:1px solid #2b3a6b;border-radius:12px;padding:28px;font-size:22px;line-height:1.6;white-space:pre-wrap;word-break:break-all">{\n  "_id": "${proof.id}",\n  "encrypted": ${proof.encrypted},\n  "content": "<span style="color:#7ee787">${proof.content.slice(0, 90)}…</span>"\n}</pre><div style="color:#9aa7c7;font-size:20px;margin-top:18px">No readable text. Only the two people's browsers can decrypt it.</div></div></body>`);
	await shot(P, null, 3.0);
	await P.close();
	await B.bringToFront();

	// 7. Groups
	scene('groups', 'Group chats', 'Admins, members, system notices, ticks for everyone', 'split');
	const C = await mk();
	await login(C, 'chitra', accounts.chitra.token);
	await A.keyboard.press('Escape');
	await click(A, 'button', 'New group');
	await sleep(500);
	await A.keyboard.type('Weekend plan', { delay: 40 });
	await shot(A, null, 0.9);
	for (const who of [USERS.ben, USERS.chitra]) {
		const box = await find(A, 'input[aria-label="Search people"]');
		await box.focus();
		await A.keyboard.down('Control'); await A.keyboard.press('KeyA'); await A.keyboard.up('Control');
		await A.keyboard.type(who[1], { delay: 15 });
		await A.waitForFunction((n) => [...document.querySelectorAll('[role=dialog] li button')].some((b) => b.textContent.includes(n)), { timeout: 8000 }, who[0]).catch(async () => { console.log('dialog text:', await A.evaluate(() => document.querySelector('[role=dialog]')?.innerText.slice(0, 300))); });
		await click(A, '[role=dialog] li button', who[0]);
	}
	await sleep(400);
	await shot(A, null, 1.2);
	await click(A, 'button[type=submit]', 'Create group');
	await sleep(1800);
	await click(C, 'button', 'Weekend plan');
	await sleep(800);
	await click(A, 'textarea, input[placeholder="Type a message"]');
	await typeSlow(A, 'Welcome to the group!', { chunk: 21 });
	await A.keyboard.press('Enter');
	await sleep(1500);
	await shot(A, C, 2.0);

	// 9. Mobile
	scene('mobile', 'Works on phones', 'Responsive layout: list and conversation as separate screens', 'mobile');
	// same browser session as Chitra above (it holds her encryption key), resized to a phone
	const M = C;
	await M.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
	await M.goto(BASE + '/chats', { waitUntil: 'networkidle2' });
	await sleep(2000);
	await shot(M, null, 1.8);
	await click(M, 'button', 'Weekend plan');
	await sleep(1500);
	await shot(M, null, 2.2);

	fs.writeFileSync(path.join(process.cwd(), 'public', 'manifest.json'), JSON.stringify({ base: BASE, scenes }, null, 1));
	console.log('frames', n, 'scenes', scenes.map((s) => `${s.id}:${s.frames.length}`).join(' '));
	await browser.close();
};
main().catch(async (e) => { console.error('FAILED', e.message); process.exit(1); });
