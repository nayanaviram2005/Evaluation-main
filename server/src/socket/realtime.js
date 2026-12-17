// Lets any part of the server (REST controllers, socket handlers) push live events to a person.
// Every logged-in socket joins the room "user:<id>", so a person with the app open on a phone and a laptop gets the event on both.
//
// With several server instances behind a proxy (see docs/SCALING.md) the Socket.IO Redis adapter makes `io.to(room).emit` reach sockets
// on every instance, and `fetchSockets` ask every instance who is in a room. So nothing here may look at this process's rooms only.
let io = null;

const userRoom = (userId) => `user:${userId}`;

const setIO = (instance) => {
	io = instance;
};

const emitToUser = (userId, event, payload) => {
	if (io) io.to(userRoom(userId)).emit(event, payload);
};

/** Which of these people have at least one app open, on any server instance? One round trip for the whole list. */
const onlineAmong = async (userIds) => {
	const ids = [...new Set(userIds.map(String))];
	// an empty room list would mean "everybody" to Socket.IO
	if (!io || !ids.length) return new Set();
	const sockets = await io.in(ids.map(userRoom)).fetchSockets();
	return new Set(sockets.map((s) => String(s.data.userId)));
};

const isOnline = async (userId) => (await onlineAmong([userId])).has(String(userId));

module.exports = { setIO, userRoom, emitToUser, onlineAmong, isOnline };
