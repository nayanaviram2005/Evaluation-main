# Running several server instances (assignment D2)

One Node process holds every Socket.IO connection in its own memory. With two processes behind a proxy, Ann on instance A and Bob on instance B
would never hear from each other: `io.to('user:bob').emit(...)` on A finds nobody. This document describes how the app avoids that and how to run it.

## What changed

| Problem with 2+ instances | What we do |
|---|---|
| A room only exists inside one process | The **Socket.IO Redis adapter** (`@socket.io/redis-adapter`) publishes every emit to Redis; every instance delivers it to its own sockets. Enabled by setting `REDIS_URL`. `server/src/socket/redisAdapter.js` |
| "Is Ann online?" looked at this process's rooms | `onlineAmong(ids)` / `isOnline(id)` in `server/src/socket/realtime.js` use `io.in(rooms).fetchSockets()`, which asks **every** instance (one round trip for a whole chat list). They are `async` now |
| "First app of this person" decided by room size | Dropped. Every connect announces `isOnline: true` (clients treat it as a set, so repeats are harmless). Two simultaneous connects on two instances can no longer both think they are the second one |
| "Last app closed, so offline" decided locally | On disconnect we wait `PRESENCE_GRACE_MS` (default 500 ms), then ask the whole cluster. This also stops a page refresh from flickering "offline" |
| Uploaded files live on one machine's disk | Both instances mount the same `uploads` volume in `docker-compose.yml`. For real hosting use shared storage (S3 etc.), which this repo does not implement |
| Socket rate limits (D4) are in memory | They are **per instance**. A flood is bounded by *instances × limit*, which is still bounded; an exact cluster-wide limit would need Redis counters and was not built |

With `REDIS_URL` unset nothing changes: the default in-memory adapter is used and there is no Redis dependency at run time.

Sticky sessions are **not** needed because the web app opens WebSockets first (`transports: ['websocket', 'polling']`). If you allow the long-polling fallback
behind a proxy, add sticky routing, otherwise a polling session can hit an instance that does not know it. The shipped nginx config uses plain round-robin
on purpose, to show that Redis, not stickiness, is what connects the users.

## Run it

```
docker compose --profile scale up --build
```

This starts MongoDB, Redis, two API containers (`api1`, `api2`) and an nginx proxy on <http://localhost:8080> (`deploy/nginx.conf`).
Then point the web app at the proxy:

```
VITE_PROXY_TARGET=http://localhost:8080 npm run dev -w client
```

Watch the instances alternate: `curl -i http://localhost:8080/api/health` shows `X-Served-By: <ip>` changing between requests.
Open the app as two different users (two browsers); because connections are spread round-robin they usually land on different instances, and messages,
typing, ticks and online status still work. `docker compose logs api1 api2` shows which one handled what.

Without Docker: run Redis yourself, then two servers on different ports with the same `MONGO_URI` and `REDIS_URL=redis://127.0.0.1:6379`.

## Tests

`server/tests/scale-out.test.js` starts **two real server processes** against one in-memory MongoDB and one Redis, and checks that

- messages, typing events and read ticks cross between users connected to different instances,
- the chat list on instance B shows a partner who is connected to instance A as online (and vice versa),
- a person with apps on both instances stays online until the last one closes.

It is skipped unless `REDIS_URL` is set:

```
docker compose --profile scale up -d redis
REDIS_URL=redis://127.0.0.1:6379 npm test -w server
```

> Honest status: this test was written but **has not been run against a real Redis in the environment where the work was done** (no Docker daemon or Redis was available there).
> The single-instance behaviour (`REDIS_URL` unset), including the async presence code, is covered by the normal suite, which passes. Run the command above before relying on it.

## Not covered

- Redis itself is a single point of failure here (no Sentinel/Cluster). The adapter reconnects when Redis comes back, and events published while it was down are lost; clients recover through their normal refetch on reconnect.
- A dead instance is noticed by the adapter's heartbeat; a `fetchSockets` call during that window can wait up to its timeout (5 s default) for the missing answer.
- Rate limits and the presence grace timers are per instance.
