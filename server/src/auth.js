// Authentication routes under /api/auth (PBI-01, 02, 04): password registration and
// login, Google sign-in, the current user, first-sign-in account type, and logout.
// Sessions are stored in MongoDB; the browser only holds an HttpOnly session cookie.
const { Router } = require('express');
const session = require('express-session');
const { hashPassword, verifyPassword, validPassword } = require('./password');
const { createRateLimiter } = require('./security');
const { HttpError, DUPLICATE_KEY } = require('./http');
const { accountTypeParam, roleOf } = require('./roles');
const { COOKIE_NAME, sessionCookieOptions } = require('./session');

// Sessions last 7 days from sign-in.
const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

// The signed-in user's own account as sent to the browser. Never used for other users.
function publicUser(user) {
  return {
    id: String(user._id),
    email: user.email,
    username: user.username ?? null,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    // Every account has exactly one sign-in method; the frontend picks the account
    // deletion confirmation (password or typed name) from it.
    authMethod: user.googleId ? 'google' : 'password',
    // Only ever sent to the account holder: every response using publicUser is their own.
    admin: user.admin === true,
    // Read from the database on every response, so a restored session reflects it (#117).
    role: roleOf(user),
    // True while a Google account created on its first sign-in may choose its account type (#118).
    accountTypePending: user.accountTypePending === true,
  };
}

// Middleware for routes that need a signed-in user: 401 when the session has no user.
function requireAuth(req, res, next) {
  if (!req.session?.userId) {
    return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } });
  }
  return next();
}

// Builds the /api/auth router. `users` is the User model, `store` the MongoDB session
// store, and `verifyGoogleToken` is absent when Google sign-in isn't configured.
function createAuthRouter({ frontendOrigin, sessionSecret, secureCookies, store, users, verifyGoogleToken }) {
  const router = Router();
  const cookieOptions = sessionCookieOptions({ secureCookies });

  // --- Middleware shared by every auth route ---

  // Auth responses carry personal data and session changes, so browsers must not cache them.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // The frontend uses a GIS JavaScript callback, not Google's direct form POST.
  // Exact Origin validation protects login and logout against cross-site requests.
  router.use((req, res, next) => {
    if (req.method === 'POST' && req.get('Origin') !== frontendOrigin) {
      return res.status(403).json({ error: { code: 'INVALID_ORIGIN', message: 'Request origin is not allowed.' } });
    }
    return next();
  });
  router.use(session({
    name: COOKIE_NAME,
    secret: sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    cookie: { ...cookieOptions, maxAge: SESSION_MAX_AGE },
  }));

  // One independent per-IP counter for each sign-in endpoint: 30 attempts per 15 minutes
  // slows password guessing without getting in the way of a real user.
  const authRateLimiter = () => createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    message: 'Too many authentication attempts. Try again later.',
  });

  // Starts a session for `user` and responds with their account. The session ID is
  // regenerated first so an ID planted before login can't be reused (session fixation).
  async function signIn(req, res, user, status = 200) {
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.userId = String(user._id);
    await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
    return res.status(status).json({ user: publicUser(user) });
  }
  // --- Routes ---

  // POST /api/auth/register: create a password account and sign it in (201).
  // Usernames are 3-30 lowercase letters, digits or underscores; 409 if taken.
  router.post('/register', authRateLimiter(), async (req, res) => {
    const { username, email, password } = req.body || {};
    const normalizedUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!req.is('application/json') || !/^[a-z0-9_]{3,30}$/.test(normalizedUsername) ||
        normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(normalizedEmail) || !validPassword(password)) {
      return res.status(400).json({ error: { code: 'INVALID_REGISTRATION', message: 'Use a username of 3-30 letters, numbers, or underscores, a valid email, and a password of 15-128 characters.' } });
    }
    // No role means a regular account, so the original registration body still works.
    const role = accountTypeParam(req.body, { required: false });
    let user;
    try {
      user = await users.create({ username: normalizedUsername, email: normalizedEmail,
        displayName: normalizedUsername, passwordHash: await hashPassword(password), role });
    } catch (error) {
      if (error.code === DUPLICATE_KEY) {
        return res.status(409).json({ error: { code: 'ACCOUNT_EXISTS', message: 'That username or email is already registered.' } });
      }
      throw error;
    }
    return signIn(req, res, user, 201);
  });

  // POST /api/auth/login: sign in with a username or email plus password. Unknown
  // accounts and wrong passwords get the same 401, so the response doesn't reveal
  // which usernames exist (verifyPassword also runs when no user is found).
  router.post('/login', authRateLimiter(), async (req, res) => {
    const { identifier, password } = req.body || {};
    if (!req.is('application/json') || typeof identifier !== 'string' || !identifier.trim() ||
        identifier.length > 254 || typeof password !== 'string' || !password || [...password].length > 128) {
      return res.status(400).json({ error: { code: 'INVALID_LOGIN', message: 'A username or email and password are required.' } });
    }
    const normalized = identifier.trim().toLowerCase();
    const user = await users.findOne({
      ...(normalized.includes('@') ? { email: normalized } : { username: normalized }),
      passwordHash: { $type: 'string' },
    }).select('+passwordHash');
    const matches = await verifyPassword(password, user?.passwordHash);
    if (!user || !matches) {
      return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Username, email, or password is incorrect.' } });
    }
    return signIn(req, res, user);
  });

  // POST /api/auth/google: verify a Google ID token, then find or create the account
  // and sign it in. 503 when Google sign-in isn't configured on this server.
  router.post('/google', authRateLimiter(), async (req, res) => {
    if (!verifyGoogleToken) {
      return res.status(503).json({ error: { code: 'GOOGLE_NOT_CONFIGURED', message: 'Google sign-in is not configured.' } });
    }
    const credential = req.body?.credential;
    if (!req.is('application/json') || typeof credential !== 'string' || !credential.trim() || credential.length > 10000) {
      return res.status(400).json({ error: { code: 'INVALID_CREDENTIAL', message: 'A Google ID token is required as a JSON credential.' } });
    }

    let profile;
    try {
      profile = await verifyGoogleToken(credential);
    } catch {
      return res.status(401).json({ error: { code: 'INVALID_GOOGLE_TOKEN', message: 'Google sign-in could not be verified.' } });
    }
    if (!profile?.sub || !profile.email || profile.email_verified !== true) {
      return res.status(401).json({ error: { code: 'INVALID_GOOGLE_TOKEN', message: 'A verified Google account is required.' } });
    }

    // Match only Google's stable subject, never link accounts by email address.
    const user = await users.findOneAndUpdate({ googleId: profile.sub }, {
      $set: {
        email: profile.email,
        avatarUrl: profile.picture || '',
      },
      // Only an account created by this sign-in may choose its account type (#118).
      $setOnInsert: { displayName: profile.name || 'SideQuest player', role: 'regular', accountTypePending: true },
    }, { upsert: true, returnDocument: 'after', runValidators: true });

    // Rotate the session ID after authentication to prevent session fixation.
    return signIn(req, res, user);
  });

  // GET /api/auth/me: the signed-in user, used by the frontend to restore a session on
  // page load. A session whose account was deleted is ended and gets 401.
  router.get('/me', requireAuth, async (req, res) => {
    const user = await users.findById(req.session.userId);
    if (!user) {
      await new Promise((resolve, reject) => req.session.destroy(error => error ? reject(error) : resolve()));
      res.clearCookie(COOKIE_NAME, cookieOptions);
      return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } });
    }
    return res.json({ user: publicUser(user) });
  });

  // First-sign-in account type choice for a new Google account (#118). The filter on
  // accountTypePending makes the choice atomic: a repeat, a competing request, or an
  // account that was never eligible matches nothing and gets 409.
  router.post('/account-type', requireAuth, async (req, res) => {
    const role = accountTypeParam(req.is('application/json') ? req.body : undefined, { required: true });
    const user = await users.findOneAndUpdate({ _id: req.session.userId, accountTypePending: true }, {
      $set: { role, accountTypePending: false },
    }, { returnDocument: 'after', runValidators: true });
    if (!user) {
      throw new HttpError(409, 'ACCOUNT_TYPE_NOT_PENDING', 'This account has already chosen its account type or cannot choose one.');
    }
    return res.json({ user: publicUser(user) });
  });

  // POST /api/auth/logout: end the session and clear the cookie (204).
  router.post('/logout', async (req, res) => {
    await new Promise((resolve, reject) => req.session.destroy(error => error ? reject(error) : resolve()));
    res.clearCookie(COOKIE_NAME, cookieOptions);
    return res.sendStatus(204);
  });

  return router;
}

module.exports = { createAuthRouter, requireAuth };
