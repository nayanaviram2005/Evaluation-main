# End-to-end encryption (assignment D3)

Turn it on per chat (🛡 button in a direct chat's header). From then on, new **text** messages in that chat are encrypted in the browser and the server stores
and relays only ciphertext it cannot read.

## How it works

| Piece | Choice |
|---|---|
| Keys | Each person has an **ECDH P-256** key pair, made in the browser on first login (Web Crypto, no library). The public key is sent to the server; the private key stays in this browser's IndexedDB |
| Key exchange | Chat key = **HKDF-SHA-256( ECDH(my private, their public) )** → AES-256-GCM key. Both people derive the same key without it ever being sent. I can also read my own sent messages |
| Message | `e2ee:v1:<sender key id>:<receiver key id>:<base64url(IV ‖ ciphertext)>`. Fresh random 96-bit IV each time. The **chat id is authenticated data** (AES-GCM AAD), so a ciphertext cannot be moved into another chat. Tampering fails decryption |
| Key id / safety code | First 16 hex chars of SHA-256(`x.y` of the public key). Shown in the chat's encryption dialog; two people compare them out of band to rule out a swapped key |
| Server checks | Accepts `encrypted` messages only in an encrypted chat, only in the envelope format, and only if both key ids are the **current** keys of the two people (otherwise `KEYS_CHANGED`, the app fetches the new key and encrypts again). Plain text in an encrypted chat is refused (socket, file captions, edits, forwards) |
| Key history | The server keeps every public key a person has had, so old messages can still be decrypted by whoever still has the matching private key |
| Backup | Optional. The private keys are wrapped with a passphrase (PBKDF2-SHA-256, 600 000 iterations → AES-GCM) **in the browser** and the opaque blob is stored on the server. Without the passphrase it is useless |

Code: `client/src/crypto/` (primitives, keystore, service), `server/src/utils/e2ee.js`, `server/src/controllers/keys.controller.js`.
Tests: `server/tests/e2ee.test.js` (the database holds no readable text; validation; key change). The browser primitives were checked against the server's key-id
computation and for tamper / wrong-chat / wrong-key / wrong-passphrase failures.

## Key loss, in the UI

| Situation | What the person sees |
|---|---|
| New device or cleared browser data, backup exists | Banner "This device doesn't have your encryption key". Encrypted messages show "🔒 This message can't be read on this device". **Restore** with the backup passphrase (a wrong passphrase is refused) |
| Same, no backup or forgotten passphrase | **Start over with a new key**, after a clear warning. Old encrypted messages stay unreadable for them; their chat partners get the new key automatically |
| Partner changed their key | The chat updates to the new key; the next message is encrypted for it. Old messages remain readable by the person who still has the old private key, since the key id in each message says which key to use |
| Both people lost their keys | The history is gone. That is what end-to-end means |

## Threat model

**Protected against**

- A curious or breached **server / database / backup / admin**: they hold ciphertext, public keys and a passphrase-wrapped key blob. No message text, no private key.
- A **passive network attacker** (on top of HTTPS): same.
- **Tampering or replay into another chat**: AES-GCM with the chat id as AAD rejects it.

**Not protected against (chosen, not forgotten)**

1. **A malicious server that swaps public keys** (active man-in-the-middle at key exchange). The server hands out the keys, so it could hand out its own. The only defence here is comparing **safety codes** by hand; there is no automatic key transparency or trust-on-first-use alerting beyond showing the code.
2. **A compromised browser or an XSS bug.** Script running in the page can read the keys from IndexedDB (they are stored extractable so a backup can be made) and the decrypted text on screen. The server also serves the JavaScript that does the encryption, so a malicious server could ship code that leaks plaintext. Real E2EE needs code the server cannot change (an app or a signed/pinned bundle); a web page cannot give that.
3. **Metadata**: who talks to whom, when, how often, message sizes, delivery/read ticks, typing, online status, and group membership are all visible to the server.
4. **Files, photos, voice notes** are *not* encrypted. Only text (and file captions) are.
5. **Groups** are not encrypted. Group key distribution and rotation when members change is a different problem that was out of scope.
6. **Messages from before** encryption was turned on stay readable in the database. It also cannot be turned off.
7. **Unsent messages** wait in this device's localStorage as plain text (so they survive a reload and can be re-encrypted if the other person's key changes).
8. **No forward secrecy / post-compromise security.** One long-lived key pair per person; if a private key (or its backup passphrase) leaks, every message to or from that key can be decrypted. A double-ratchet (Signal-style) design would fix that and was not attempted.
9. **A weak backup passphrase** can be guessed offline by whoever holds the server's data. Use a long one.

## What it changes in the app

- **Search**: the server cannot search ciphertext, so search in an encrypted chat finds only older, plain messages (the UI says so).
- **Forward**: encrypted messages cannot be forwarded (re-encrypting for another chat needs the sender's app); the menu entry is hidden.
- **Previews, notifications, starred list, reply quotes**: decrypted in the browser. Notifications are shown by the browser from decrypted text, nothing is sent to the server.
- **Edit**: re-encrypted on the client.
- Everything else (ticks, typing, reactions, replies, offline outbox) works as before; reactions are not encrypted.

## Not verified

The flow was tested in one browser with two users (turn on, send, read, backup, simulate lost device, wrong and right passphrase). It was **not** tested on Safari or mobile browsers, with a real second device, or with browsers that restrict IndexedDB in private mode.
