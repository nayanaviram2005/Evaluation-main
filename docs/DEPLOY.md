# Deploying

The app is one Node service: the API, Socket.IO and (when `client/dist` exists) the built web app. It needs
**MongoDB**, a host that allows **WebSockets**, and somewhere to keep **uploaded files**. A static host or a serverless platform
(Vercel, Netlify) cannot run the Socket.IO server.

## Recommended: Render (web service) + MongoDB Atlas (free)

1. **Database**: in MongoDB Atlas create a free M0 cluster, a database user, allow access from anywhere (`0.0.0.0/0`, Render has no fixed IP on the free plan) and copy the connection string.
2. **Service**: in Render choose *New > Blueprint*, point it at the repo and branch. `render.yaml` defines the build (`npm install --include=dev && npm run build`) and start (`npm start -w server`) commands.
3. **Environment**: set `MONGO_URI` (the Atlas string) and `CLIENT_ORIGIN` (the service's own URL, e.g. `https://vedaz-chat.onrender.com`). `JWT_SECRET` is generated for you.
4. Open the URL. Register two accounts (or run `npm run seed` once against the Atlas database for the demo users) and chat between two browsers.

Check it: `GET /api/health` returns `{ ok: true }`; the browser's network tab shows a `websocket` connection to `/socket.io/`.

### Things the free plan does not give you

- **Uploaded files are lost on every redeploy and restart** (the disk is ephemeral). Photos, voice notes and avatars would vanish. For real use attach a persistent disk (paid) mounted at `server/uploads`, or move uploads to object storage (not implemented here).
- The service **sleeps after inactivity**; the first request takes about a minute, and open sockets are dropped.
- One instance only. For several, see [SCALING.md](SCALING.md) (needs Redis and shared file storage).

## Other hosts

Anything that runs `npm install && npm run build` then `npm start -w server` with the same environment variables works (Railway, Fly.io with a volume, a VPS behind nginx with WebSocket upgrade headers; see `deploy/nginx.conf`).
For the client on a different origin from the API, build it with `VITE_API_URL=https://api.example.com` and set `CLIENT_ORIGIN` on the server to the client's origin.

## Production checklist

- `JWT_SECRET` set to a long random value (the server refuses to start in production without it).
- `CLIENT_ORIGIN` equal to the site's real origin(s).
- HTTPS (Render provides it). Browser notifications, `crypto.subtle` (end-to-end encryption) and the microphone need a secure context.
