const mongoose = require('mongoose');

const VISIBILITIES = ['public', 'followers', 'private'];
const ROLES = ['regular', 'developer'];

const userSchema = new mongoose.Schema({
  googleId: { type: String },
  email: { type: String, required: true, trim: true, lowercase: true },
  displayName: { type: String, required: true, trim: true },
  avatarUrl: { type: String, default: '' },
  username: { type: String, unique: true, sparse: true, trim: true, lowercase: true,
    required() { return Boolean(this.passwordHash); } },
  passwordHash: { type: String, select: false },
  bio: { type: String, default: '', trim: true, maxlength: 300 },
  // Who may see the wishlist and the rest of the profile's activity (PBI-29, PBI-31).
  // `followers` means users who follow this account. Documents saved before
  // activityVisibility existed have no value and are treated as `public`.
  wishlistVisibility: { type: String, enum: VISIBILITIES, default: 'private' },
  activityVisibility: { type: String, enum: VISIBILITIES, default: 'public' },
  // Grants the admin pages and routes. Set only by server/scripts/set-admin.js, never by an API route.
  admin: { type: Boolean, default: false },
  // The account type (#117). `developer` is self-declared with a certification at
  // registration or first Google sign-in; it is not identity verification, and game
  // access still needs an approved GameDeveloper request. Documents saved before roles
  // existed have no value and read as `regular`; approved developers are never promoted
  // automatically (see server/scripts/set-role.js).
  role: { type: String, enum: ROLES, default: 'regular' },
  // True only for a Google account created on its first sign-in until it chooses an
  // account type (#118). Returning Google users and password accounts are never eligible.
  accountTypePending: { type: Boolean, default: false },
  // Set only while the account is being deleted (database/accounts.js): the games whose
  // ratings must be recalculated, kept so a retried deletion still recalculates them.
  pendingRatingGames: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Game' }], default: undefined, select: false },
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

const User = mongoose.model('User', userSchema);
User.VISIBILITIES = VISIBILITIES;
User.ROLES = ROLES;

module.exports = User;
