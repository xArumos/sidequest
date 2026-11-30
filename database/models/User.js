const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  googleId: { type: String },
  email: { type: String, required: true, trim: true, lowercase: true },
  displayName: { type: String, required: true, trim: true },
  avatarUrl: { type: String, default: '' },
  username: { type: String, unique: true, sparse: true, trim: true, lowercase: true,
    required() { return Boolean(this.passwordHash); } },
  passwordHash: { type: String, select: false },
  bio: { type: String, default: '', trim: true, maxlength: 300 },
  wishlistVisibility: { type: String, enum: ['public', 'private'], default: 'private' },
  steamId: { type: String, select: false },
  steamLinkHash: { type: String, select: false },
  steamLinkExpiresAt: { type: Date, select: false },
  // When the last library sync started (drives the sync cooldown) and when one last succeeded.
  steamSyncStartedAt: { type: Date, select: false },
  steamSyncedAt: { type: Date, select: false },
  // Set when the last sync found the Steam profile ('profile') or only its game
  // details ('gameDetails') private; cleared by the next successful sync.
  steamPrivacyIssue: { type: String, enum: ['profile', 'gameDetails'], select: false },
}, { timestamps: true, autoIndex: false });

userSchema.index({ googleId: 1 }, {
  name: 'googleId_unique', unique: true, partialFilterExpression: { googleId: { $type: 'string' } },
});
userSchema.index({ email: 1 }, {
  name: 'password_email_unique', unique: true, partialFilterExpression: { passwordHash: { $type: 'string' } },
});
userSchema.index({ steamId: 1 }, {
  unique: true, partialFilterExpression: { steamId: { $type: 'string' } },
});
userSchema.pre('validate', function () {
  // Projected existing documents may not contain their hidden password hash.
  if ((this.isNew || this.isModified('googleId') || this.isModified('passwordHash')) &&
      (Boolean(this.googleId) === Boolean(this.passwordHash))) {
    this.invalidate('googleId', 'An account must have exactly one authentication method.');
  }
});

module.exports = mongoose.model('User', userSchema);
