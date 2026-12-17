const { Schema, model } = require('mongoose');

// A person's own settings for a chat: pinned, muted, archived. Not shared with the other participants.
const chatSettingSchema = new Schema(
	{
		user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
		pinned: { type: Boolean, default: false },
		muted: { type: Boolean, default: false },
		archived: { type: Boolean, default: false },
	},
	{ timestamps: true }
);

chatSettingSchema.index({ user: 1, chat: 1 }, { unique: true });

module.exports = model('ChatSetting', chatSettingSchema);
