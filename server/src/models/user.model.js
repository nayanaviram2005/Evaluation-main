const { Schema, model } = require('mongoose');

const userSchema = new Schema(
	{
		name: { type: String, required: true, trim: true, maxlength: 60 },
		email: { type: String, required: true, unique: true, lowercase: true, trim: true },
		passwordHash: { type: String, required: true, select: false },
		avatarUrl: { type: String, default: '' },
		about: { type: String, default: 'Hey there! I am using Vedaz Chat.', maxlength: 140 },
		lastSeenAt: { type: Date, default: null },
		// End-to-end encryption (docs/ENCRYPTION.md): every public key this person has had, newest last. Private keys never reach the server.
		publicKeys: { type: [new Schema({ fingerprint: String, jwk: Schema.Types.Mixed, createdAt: { type: Date, default: Date.now } }, { _id: false })], default: [] },
		// The private key wrapped with a passphrase in the browser (PBKDF2 + AES-GCM). Opaque to us; only ever returned to its owner.
		keyBackup: { type: Schema.Types.Mixed, default: null, select: false },
	},
	{ timestamps: true }
);

userSchema.index({ name: 'text' });

userSchema.set('toJSON', {
	transform: (_doc, ret) => {
		delete ret.passwordHash;
		delete ret.publicKeys;
		delete ret.keyBackup;
		delete ret.__v;
		return ret;
	},
});

module.exports = model('User', userSchema);
