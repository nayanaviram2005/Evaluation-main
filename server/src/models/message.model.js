const { Schema, model } = require('mongoose');

const attachmentSchema = new Schema(
	{
		url: { type: String, required: true },
		name: { type: String },
		// image | video | audio | file, so the chat knows how to show it
		kind: { type: String, enum: ['image', 'video', 'audio', 'file'], default: 'file' },
		mimetype: { type: String },
		size: { type: Number },
	},
	{ _id: false }
);

// One reaction per person per message (see messageActions.setReaction)
const reactionSchema = new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User', required: true }, emoji: { type: String, required: true, maxlength: 16 } }, { _id: false });

const messageSchema = new Schema(
	{
		chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
		sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		content: { type: String, trim: true, maxlength: 12000, default: '' }, // 4000 characters of text; a ciphertext is longer
		attachments: { type: [attachmentSchema], default: [] },
		// `system`: a notice in a group ("Ann added Bob"). New kinds of message get a new type.
			// true: content is ciphertext ("e2ee:v1:...") that only the two people's apps can read
		encrypted: { type: Boolean, default: false },
		type: { type: String, enum: ['text', 'system'], default: 'text' },
		// sent -> delivered (receiver's app has it) -> read (receiver opened the chat).
		// In a group `status` is derived from the two lists below: it moves on only when EVERYONE has delivered / read it.
		status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
		deliveredTo: { type: [Schema.Types.ObjectId], default: undefined },
		readBy: { type: [Schema.Types.ObjectId], default: undefined },
		// Reply: the message this one answers (always in the same chat, checked in createMessage)
		replyTo: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
		reactions: { type: [reactionSchema], default: [] },
		editedAt: { type: Date, default: null },
		// "Delete for everyone": the row stays (replies and the chat history still point at it) but its content is gone
		deletedAt: { type: Date, default: null },
		// "Delete for me": hidden for these people only
		deletedFor: { type: [Schema.Types.ObjectId], default: [] },
		starredBy: { type: [Schema.Types.ObjectId], default: [] },
		forwarded: { type: Boolean, default: false },
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });
messageSchema.index({ starredBy: 1, createdAt: -1 });

module.exports = model('Message', messageSchema);
