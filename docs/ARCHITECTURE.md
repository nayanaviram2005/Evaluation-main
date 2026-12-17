# Architecture

## The big picture

```
 Browser A ──REST──┐                       ┌── MongoDB (users, chats, messages)
 Browser A ─socket─┤                       │
                   ├── Express + Socket.IO ┤
 Browser B ─socket─┤        (server)       └── /uploads (attachment files on disk)
 Browser B ──REST──┘
```

- **REST** (`/api`) loads things: chat list, a page of messages, find people, upload files, log in.
- **Socket.IO** carries everything live: new messages, ticks, typing, who is online.
- A person has one socket **room**, `user:<id>`. Every open app of that person (phone and laptop) joins it, so an event sent
  to the room reaches all of them. `server/src/socket/realtime.js` is the only place that knows about rooms.
  (Several server processes: set `REDIS_URL`, see [SCALING.md](SCALING.md).)

## Data model

| Model | Fields |
| --- | --- |
| User | name, email, passwordHash, avatarUrl, about, lastSeenAt, publicKeys[] (E2EE history), keyBackup (opaque, owner only) |
| Chat | participants, pairKey (unique; `idA:idB` for a direct chat, `group:<id>` for a group), lastActivityAt, `isGroup`, `name`, `admins`, `createdBy`, `encrypted` |
| ChatSetting | user, chat, pinned, muted, archived (personal; unique per user and chat) |
| Message | chat, sender, content (max 4000 text, 12000 ciphertext), attachments[], type (`text` / `system`), status, `deliveredTo` / `readBy` (groups), `replyTo`, `reactions[]`, `editedAt`, `deletedAt`, `deletedFor[]`, `starredBy[]`, `forwarded`, `encrypted` |

## Sending a message

```
sender app                              server                                  receiver app
 1. makes id, shows message "sending"
 2. emit newMessage {chatId,message,_id} ─►
                                          checks sender is in the chat
                                          saves Message (same _id), bumps chat.lastActivityAt
                      ◄─ messageSent ─────  to the sender's apps  (→ "sent")
                                          ───────── newMessageReceived ─────────►  shows it
                                                                                  3. emit message_delivered
                      ◄─ messages_status {delivered} ◄──────────────────────────
                                                                                  4. chat on screen → messages_read
                      ◄─ messages_status {read} ◄───────────────────────────────
```

- **Message ids come from the sender's app** (a MongoDB-style hex id). The message has its final id before the server sees it, so
  `messageSent` replaces the optimistic copy and a **retry can never create a duplicate**: the server stores an id once.
- No answer within 10 s → the message becomes `failed` and shows a retry button.
- **Status only moves forward** (`sent < delivered < read`). On the server `advanceStatus` filters on this; on the client `mergeMessages` does.
- If the receiver was offline, their messages become `delivered` when they connect.

## Socket events

Client → server

| Event | Payload | Notes |
| --- | --- | --- |
| `newMessage` | `{ chatId, message, _id }` + ack `{ ok, error? }` | text only; attachments go through REST |
| `message_delivered` | `{ chatId, messageIds }` | |
| `messages_read` | `{ chatId, messageIds }` | |
| `typing` / `stopTyping` | `{ chatId }` | |

Server → client

| Event | Payload | To |
| --- | --- | --- |
| `messageSent` | message DTO | the sender's apps |
| `newMessageReceived` | message DTO | the receiver's apps |
| `messages_status` | `{ chatId, messageIds, status }` | the sender's apps |
| `typing` / `stopTyping` | `{ chatId, senderId }` | the other person |
| `isOnline` | `{ userId, online }` | people who share a chat with that user |
| `onlineUsers` | `[userId]` | the socket that just connected |

## REST API

| Method and path | Purpose |
| --- | --- |
| `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | accounts |
| `GET /users?search=` | people to chat with |
| `GET /chats` | my chats with `lastMessage` and `unreadCount` |
| `POST /chats {userId}` | open (or create) the chat with someone |
| `GET /chats/:chatId` | one chat |
| `GET /messages/:chatId?limit&before` | a page of messages, oldest first. `before` = id of the oldest you have. Returns `hasMore` |
| `PUT /messages/read/:chatId` | mark everything from the other person as read |
| `POST /messages/attachments` | multipart: `chatId`, `id?`, `content?`, `files[]` |

All routes except register/login need `Authorization: Bearer <token>`. Sockets send the token in `auth.token`.

## Client

- `useChatInbox(openChatId)` owns the chat list (React Query cache key `['chats']`) and updates it from socket events, so the list
  and the badges stay right without refetching. It also sends `message_delivered` / `messages_read`.
- `useConversation(chatId)` owns the messages of the open chat: loading, sending, retry, ticks, typing.
- The page (`ChatsPage`) shows the list and the open chat side by side on desktop and one at a time on a phone.

## Where to hook in

- New message kinds: `Message.type` enum, `messageDto.js`, `MessageBubble.tsx`.
- Anything that changes a message after sending (edit, delete, react): a new socket event to the other person, plus REST/socket handler that checks the sender and the chat.
- The inbox preview: `listChats` in `chat.controller.js` and `applyMessage` in `useChatInbox.ts`.

## Added in the extended version

All of this is documented where it lives; this is the map.

**Messages** (`services/messageService.js`, `services/messageActions.js`, `utils/messageDto.js`)
- Paging with `before`, `after` and `around` (jump to a message); the client list is always one contiguous run. Unseen-count button when scrolled up.
- Reply (`replyTo`, checked to be in the same chat), edit (sender, 15 min, `editedAt`), delete for me / for everyone (sender, 1 h; files are removed only when no other message uses them), one reaction per user (atomic pipeline update), star (personal), forward (up to 5 chats), search in a chat, starred list.
- The DTO is made per viewer: `starred` is personal and a message deleted for everyone loses its content.
- Live events added: `messageUpdated`, `messageRemoved`, `userUpdated`, `chatUpdated`, `chatRemoved`, `chatSettings`, `rateLimited`. `isOnline` carries `lastSeenAt`.

**Groups** (`models/chat.model.js`, `controllers/group.controller.js`, `utils/chatAccess.js`)
- Up to 50 people, admins, rename, add / remove / leave (the last admin's role passes on). Every change is a `system` message (never unread) and a `chatUpdated` to each member.
- Ticks: a group message is `delivered` / `read` only when **all** other members are (`deliveredTo` / `readBy`).
- Per-user chat settings (pin, mute, archive) live in `ChatSetting`, so one person's choice does not affect another.

**Reliability on the client** (`utils/outbox.ts`): text messages go into a localStorage outbox and are sent in order whenever the socket is connected. Offline is "sending", not "failed". Only a server refusal is "failed". Notifications and the tab title: `hooks/useNotifications.ts`.

**Voice notes**: waveform from the decoded audio, click to seek, the playback position is remembered per note. On touch screens, hold the mic to record, release to send, slide left to cancel; a short tap keeps the tap-to-record mode.

**Limits** (`utils/rateLimiter.js`): per-user token buckets for `newMessage` and `typing`, a duplicate-text spam guard and a cool-down. A refused send is acked `{ ok: false, code, error, retryAfterMs? }` (`RATE_LIMITED`, `SPAM_DUPLICATE`, `COOLDOWN`) before any database work, and the outbox waits and retries on `RATE_LIMITED`.

**Scaling**: [SCALING.md](SCALING.md). **Encryption**: [ENCRYPTION.md](ENCRYPTION.md).

New REST routes: `GET /messages/starred`, `GET /messages/search/:chatId`, `PATCH|DELETE /messages/:chatId/:messageId`, `PUT .../reaction`, `PUT .../star`, `POST .../forward`, `PATCH /users/me`, `POST /chats/groups`, `PATCH /chats/:chatId`, `POST /chats/:chatId/members`, `DELETE /chats/:chatId/members/:userId`, `PUT /chats/:chatId/admins/:userId`, `PUT /chats/:chatId/settings`, `PUT /chats/:chatId/encryption`, `GET|PUT /users/me/keys`, `GET /users/:id/keys/:fingerprint?`.
