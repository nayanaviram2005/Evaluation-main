const { createClient } = require('redis');
const { createAdapter } = require('@socket.io/redis-adapter');

/**
 * Makes this server instance share its Socket.IO rooms with the others through Redis pub/sub, so a message sent on instance A
 * reaches a user whose app is connected to instance B. Call it before the server starts listening.
 * Returns a function that closes the Redis connections.
 */
const attachRedisAdapter = async (io, url) => {
	const pub = createClient({ url });
	const sub = pub.duplicate();
	for (const [name, client] of [['pub', pub], ['sub', sub]]) client.on('error', (err) => console.error(`[redis:${name}]`, err.message));
	await Promise.all([pub.connect(), sub.connect()]);
	io.adapter(createAdapter(pub, sub));
	return async () => {
		await Promise.all([pub.quit(), sub.quit()]);
	};
};

module.exports = attachRedisAdapter;
