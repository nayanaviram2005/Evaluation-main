// Per-user limits for socket events (the REST API has its own express-rate-limit).
//
//  - A token bucket per user and event: a short burst is fine (a quick "ok, on my way, see you"), a sustained flood is not.
//    The key is the USER, not the socket, so opening twenty tabs does not give twenty times the allowance.
//  - A spam guard: the same text sent over and over is refused even when it is slow enough for the bucket.
//  - A cool-down: a user who keeps hammering after being refused is refused outright for a while, which costs us one map lookup
//    per event instead of any database work.
//
// All state is in this process. With several server instances (see docs/SCALING.md) the limit is per instance, which still
// bounds a flood to (instances x limit); a shared limiter would need Redis, which we did not add for this.

const DEFAULTS = {
	messageBurst: 10, // messages that can be sent at once
	messagesPerSecond: 3, // sustained rate after the burst
	typingBurst: 12,
	typingPerSecond: 4,
	duplicateLimit: 5, // the same text this many times ...
	duplicateWindowMs: 20000, // ... within this window counts as spam
	strikeLimit: 25, // refusals within strikeWindowMs ...
	strikeWindowMs: 10000,
	cooldownMs: 15000, // ... earn this long a cool-down
};

const fromEnv = (env = process.env) => {
	const num = (name, fallback) => {
		const value = Number(env[name]);
		return Number.isFinite(value) && value > 0 ? value : fallback;
	};
	return {
		messageBurst: num('RATE_MESSAGE_BURST', DEFAULTS.messageBurst),
		messagesPerSecond: num('RATE_MESSAGES_PER_SECOND', DEFAULTS.messagesPerSecond),
		typingBurst: num('RATE_TYPING_BURST', DEFAULTS.typingBurst),
		typingPerSecond: num('RATE_TYPING_PER_SECOND', DEFAULTS.typingPerSecond),
		duplicateLimit: num('RATE_DUPLICATE_LIMIT', DEFAULTS.duplicateLimit),
		duplicateWindowMs: num('RATE_DUPLICATE_WINDOW_MS', DEFAULTS.duplicateWindowMs),
		strikeLimit: num('RATE_STRIKE_LIMIT', DEFAULTS.strikeLimit),
		strikeWindowMs: num('RATE_STRIKE_WINDOW_MS', DEFAULTS.strikeWindowMs),
		cooldownMs: num('RATE_COOLDOWN_MS', DEFAULTS.cooldownMs),
	};
};

class SocketLimiter {
	constructor(options = {}) {
		this.options = { ...DEFAULTS, ...options };
		this.buckets = new Map(); // `${event}:${user}` -> { tokens, at }
		this.duplicates = new Map(); // `${user}:${text}` -> [timestamps]
		this.strikes = new Map(); // user -> { count, since, until }
		this.lastNotice = new Map(); // user -> when we last told them about typing being dropped
		this.sweeper = setInterval(() => this.sweep(), 60000);
		this.sweeper.unref();
	}

	stop() {
		clearInterval(this.sweeper);
	}

	/** Take one token. Returns { ok: true } or { ok: false, retryAfterMs }. */
	take(event, userId, now = Date.now()) {
		const burst = event === 'typing' ? this.options.typingBurst : this.options.messageBurst;
		const perSecond = event === 'typing' ? this.options.typingPerSecond : this.options.messagesPerSecond;
		const key = `${event}:${userId}`;
		const bucket = this.buckets.get(key) || { tokens: burst, at: now };
		bucket.tokens = Math.min(burst, bucket.tokens + ((now - bucket.at) / 1000) * perSecond);
		bucket.at = now;
		if (bucket.tokens >= 1) {
			bucket.tokens -= 1;
			this.buckets.set(key, bucket);
			return { ok: true };
		}
		this.buckets.set(key, bucket);
		return { ok: false, retryAfterMs: Math.ceil(((1 - bucket.tokens) / perSecond) * 1000) };
	}

	/** Is this user in the cool-down? */
	coolingDown(userId, now = Date.now()) {
		const strike = this.strikes.get(userId);
		if (strike && strike.until > now) return { ok: false, retryAfterMs: strike.until - now };
		return { ok: true };
	}

	/** Record a refusal; enough of them in a short time start a cool-down. */
	strike(userId, now = Date.now()) {
		let strike = this.strikes.get(userId);
		if (!strike || now - strike.since > this.options.strikeWindowMs) strike = { count: 0, since: now, until: 0 };
		strike.count += 1;
		if (strike.count >= this.options.strikeLimit) {
			strike.until = now + this.options.cooldownMs;
			strike.count = 0;
			strike.since = now;
		}
		this.strikes.set(userId, strike);
	}

	/** The same text again and again. Returns true when this one should be refused. */
	isDuplicateSpam(userId, text, now = Date.now()) {
		const key = `${userId}:${text.trim().toLowerCase().slice(0, 200)}`;
		const recent = (this.duplicates.get(key) || []).filter((t) => now - t < this.options.duplicateWindowMs);
		if (recent.length >= this.options.duplicateLimit) {
			this.duplicates.set(key, recent);
			return true;
		}
		recent.push(now);
		this.duplicates.set(key, recent);
		return false;
	}

	/** Typing is dropped quietly; the user hears about it at most once every few seconds. */
	shouldNotify(userId, now = Date.now()) {
		const last = this.lastNotice.get(userId) || 0;
		if (now - last < 5000) return false;
		this.lastNotice.set(userId, now);
		return true;
	}

	/** Called for every newMessage. Returns { ok: true } or { ok: false, code, error, retryAfterMs? }. */
	checkMessage(userId, text, now = Date.now()) {
		const cooling = this.coolingDown(userId, now);
		if (!cooling.ok) {
			return { ok: false, code: 'COOLDOWN', retryAfterMs: cooling.retryAfterMs, error: `You are sending too many messages. Try again in ${Math.ceil(cooling.retryAfterMs / 1000)} s.` };
		}
		const taken = this.take('newMessage', userId, now);
		if (!taken.ok) {
			this.strike(userId, now);
			return { ok: false, code: 'RATE_LIMITED', retryAfterMs: taken.retryAfterMs, error: 'You are sending messages too fast. Slow down a little.' };
		}
		if (this.isDuplicateSpam(userId, text, now)) {
			this.strike(userId, now);
			return { ok: false, code: 'SPAM_DUPLICATE', error: 'You already sent this message several times. Please wait before sending it again.' };
		}
		return { ok: true };
	}

	sweep(now = Date.now()) {
		for (const [key, bucket] of this.buckets) if (now - bucket.at > 60000) this.buckets.delete(key);
		for (const [key, times] of this.duplicates) if (!times.some((t) => now - t < this.options.duplicateWindowMs)) this.duplicates.delete(key);
		for (const [key, strike] of this.strikes) if (strike.until < now && now - strike.since > this.options.strikeWindowMs) this.strikes.delete(key);
		for (const [key, at] of this.lastNotice) if (now - at > 60000) this.lastNotice.delete(key);
	}
}

module.exports = { SocketLimiter, fromEnv, DEFAULTS };
