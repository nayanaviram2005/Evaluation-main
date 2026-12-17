const http = require('http');
const env = require('./config/env');
const connectDB = require('./config/db');
const createApp = require('./app');
const setupSocket = require('./socket');
const attachRedisAdapter = require('./socket/redisAdapter');

const start = async () => {
	await connectDB();
	const server = http.createServer(createApp());
	const io = setupSocket(server);
	if (env.redisUrl) {
		await attachRedisAdapter(io, env.redisUrl);
		console.log('[server] Socket.IO is shared with other instances through Redis');
	}
	server.listen(env.port, () => console.log(`[server] listening on http://localhost:${env.port}`));
};

start().catch((err) => {
	console.error('[server] failed to start:', err.message);
	process.exit(1);
});
