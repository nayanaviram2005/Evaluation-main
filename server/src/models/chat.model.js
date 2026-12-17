const { Schema, model } = require('mongoose');

const MAX_GROUP_MEMBERS = 50;

// A conversation: either between exactly two people (direct) or a group.
// `pairKey` ("<smallerId>:<largerId>") makes a pair of people have exactly one direct chat, even if both press "new chat"
// at the same moment. Groups get a unique key of their own ("group:<id>"), so one unique index serves both kinds.
const chatSchema = new Schema(
	{
		participants: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			validate: [
				function (v) {
					return this.isGroup ? v.length >= 1 && v.length <= MAX_GROUP_MEMBERS : v.length === 2;
				},
				`A direct chat has exactly two participants; a group has 1 to ${MAX_GROUP_MEMBERS}`,
			],
		},
		isGroup: { type: Boolean, default: false },
		// groups only
		name: { type: String, trim: true, maxlength: 60 },
		admins: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: undefined },
		createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
		pairKey: { type: String, required: true, unique: true },
		// Direct chats only: once on, new text messages must be end-to-end encrypted (it cannot be turned off again)
		encrypted: { type: Boolean, default: false },
		// Bumped on every new message: the chat list is sorted by it
		lastActivityAt: { type: Date, default: Date.now },
	},
	{ timestamps: true }
);

chatSchema.index({ participants: 1, lastActivityAt: -1 });

chatSchema.statics.makePairKey = (a, b) => [String(a), String(b)].sort().join(':');
chatSchema.statics.MAX_GROUP_MEMBERS = MAX_GROUP_MEMBERS;

module.exports = model('Chat', chatSchema);
