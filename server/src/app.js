const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const env = require('./config/env');
const routes = require('./routes');
const { UPLOAD_DIR } = require('./middleware/upload');
const { notFound, errorHandler } = require('./middleware/errorHandler');

// The built web app (npm run build). When it exists the server serves it too, so one service is the whole site.
const CLIENT_DIST = path.join(__dirname, '..', '..', 'client', 'dist');

const createApp = () => {
	const app = express();
	const serveClient = fs.existsSync(path.join(CLIENT_DIST, 'index.html'));
	app.use(
		helmet({
			crossOriginResourcePolicy: { policy: 'cross-origin' },
			// the app previews picked files and records voice notes as blob: URLs and talks to its own WebSocket
			contentSecurityPolicy: { directives: { 'default-src': ["'self'"], 'img-src': ["'self'", 'data:', 'blob:'], 'media-src': ["'self'", 'blob:'], 'connect-src': ["'self'", 'ws:', 'wss:'], 'style-src': ["'self'", "'unsafe-inline'"], 'object-src': ["'none'"], 'frame-ancestors': ["'self'"], 'upgrade-insecure-requests': null } },
		})
	);
	app.use(cors({ origin: env.clientOrigins, credentials: true }));
	app.use(express.json({ limit: '100kb' }));
	// Uploaded files: never let a browser guess a type and run it
	app.use('/uploads', express.static(UPLOAD_DIR, { setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
	app.use('/api', routes);
	if (serveClient) {
		app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
		// any other page is the single-page app (its own router decides what to show)
		app.get(/^\/(?!api\/|uploads\/|socket\.io\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
	}
	app.use(notFound);
	app.use(errorHandler);
	return app;
};

module.exports = createApp;
