// Steam account linking under /api/steam (PBI-23): connect with Steam OpenID 2.0, see
// the linked account, and disconnect. Library sync and achievements live in
// steamLibrary.js; this file never needs a Steam Web API key except for the persona name.
const { createHash, randomBytes } = require('node:crypto');
const { Router } = require('express');
const User = require('sidequest-database/models/User');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const SteamAchievements = require('sidequest-database/models/SteamAchievements');
const { HttpError, DUPLICATE_KEY } = require('./http');
const { isSteamEnabled } = require('./steamConfig');

const endpoint = 'https://steamcommunity.com/openid/login';
// OpenID 2.0 requires this exact namespace identifier. Steam requests use the HTTPS endpoint above.
const namespace = 'http://specs.openid.net/auth/2.0'; //NOSONAR
const callbackPath = '/api/steam/callback';
const linkLifetime = 10 * 60 * 1000;
const signedFields = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle'];
const clearPending = { steamLinkHash: '', steamLinkExpiresAt: '' };
// Persona lookups (#40) are cached per Steam ID so loading a profile costs at
// most one GetPlayerSummaries call per account every 10 minutes.
const PERSONA_TTL_MS = 10 * 60 * 1000;
const PERSONA_CACHE_MAX = 1000;
const noPersona = { personaName: null, avatarUrl: null, profileUrl: null };

// The persona for a linked Steam ID, or nulls when Steam is disabled or fails.
// Linking never depends on the Steam Web API, so a failure is never an error.
function createPersonaLookup({ steamApi, ttlMs = PERSONA_TTL_MS, now = Date.now, logger = console }) {
  const cache = new Map(); // steamId → { persona, expiresAt }
  return async function persona(steamId) {
    if (!steamApi) return noPersona;
    const hit = cache.get(steamId);
    if (hit && hit.expiresAt > now()) return hit.persona;
    let player;
    try {
      [player] = await steamApi.getPlayerSummaries(steamId);
    } catch (error) {
      logger.error('Steam persona lookup failed:', error.message);
      return noPersona;
    }
    const value = player
      ? { personaName: player.personaName || null, avatarUrl: player.avatarUrl || null, profileUrl: player.profileUrl || null }
      : noPersona;
    cache.delete(steamId);
    cache.set(steamId, { persona: value, expiresAt: now() + ttlMs });
    if (cache.size > PERSONA_CACHE_MAX) cache.delete(cache.keys().next().value);
    return value;
  };
}

// Binds a link attempt to both its random state and the browser's session, so a
// callback URL can't be replayed from another browser. Only this hash is stored.
function linkHash(state, sessionId) {
  return createHash('sha256').update(state).update(sessionId).digest('hex');
}

// The Steam sign-in page URL. `identifier_select` lets the user pick their account;
// Steam sends them back to `returnTo` with a signed assertion.
function signInUrl(frontendOrigin, returnTo) {
  const identifier = namespace + '/identifier_select';
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    'openid.ns': namespace,
    'openid.mode': 'checkid_setup',
    'openid.return_to': returnTo,
    'openid.realm': frontendOrigin + '/',
    'openid.claimed_id': identifier,
    'openid.identity': identifier,
  });
  return url.href;
}

// Steam is the only provider we trust for IDs in the Steam Community namespace.
// Verify directly with its fixed endpoint and never follow callback-supplied URLs.
async function verifyAssertion(query, returnTo, fetchSteam) {
  const fields = Object.entries(query).filter(([key]) => key.startsWith('openid.'));
  if (fields.some(([, value]) => typeof value !== 'string' || value.length > 2048)) return null;
  const assertion = new URLSearchParams(fields);
  const claimedId = assertion.get('openid.claimed_id');
  const steamId = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(claimedId)?.[1];
  const nonce = assertion.get('openid.response_nonce') || '';
  const timestamp = Date.parse(nonce.slice(0, 20));
  const signed = (assertion.get('openid.signed') || '').split(',');
  if (!steamId || assertion.get('openid.identity') !== claimedId ||
      assertion.get('openid.ns') !== namespace || assertion.get('openid.mode') !== 'id_res' ||
      assertion.get('openid.op_endpoint') !== endpoint || assertion.get('openid.return_to') !== returnTo ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z[!-~]{0,235}$/.test(nonce) ||
      !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > linkLifetime ||
      !assertion.get('openid.sig') ||
      !signedFields.every(field => signed.includes(field) && assertion.get('openid.' + field))) return null;

  // Steam checks the signature and nonce. The signed return URL binds the
  // assertion to one pending link, which MongoDB consumes when the link is saved.
  assertion.set('openid.mode', 'check_authentication');
  try {
    const response = await fetchSteam(endpoint, {
      method: 'POST',
      body: assertion,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok && (await response.text()).split(/\r?\n/).includes('is_valid:true')) return steamId;
  } catch {
    // The user can start a fresh attempt if Steam is unavailable.
  }
  return null;
}

/**
 * @param {object} options
 * @param {Function} options.requireAuth
 * @param {string} options.frontendOrigin
 * @param {Function} [options.fetchSteam] fetch for OpenID verification
 * @param {{ enabled: boolean, apiKey?: string }} [options.steamConfig] config.steam
 * @param {{ getPlayerSummaries: Function }|null} [options.steamApi] from createSteamApi(); only
 *   used for the persona, so linking works without it
 */
function createSteamRouter({
  requireAuth, frontendOrigin, fetchSteam = fetch, steamConfig = { enabled: false }, steamApi = null,
  personaTtlMs = PERSONA_TTL_MS, now = Date.now, logger = console,
}) {
  const router = Router();
  const persona = createPersonaLookup({
    steamApi: isSteamEnabled(steamConfig) ? steamApi : null, ttlMs: personaTtlMs, now, logger,
  });
  const returnTo = state => `${frontendOrigin}${callbackPath}?state=${state}`;
  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });

  // GET /api/steam: the caller's linked Steam ID and persona name, or { steamId: null }.
  router.get('/', requireAuth, async (req, res) => {
    const user = await User.findById(req.session.userId).select('+steamId').lean();
    if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in.');
    if (!user.steamId) return res.json({ steamId: null });
    return res.json({ steamId: user.steamId, ...await persona(user.steamId) });
  });

  // POST /api/steam/connect: start linking and redirect to Steam's sign-in page.
  // A native form POST, so a signed-out browser is sent to sign-in rather than
  // shown a JSON 401 (#110). It writes nothing without a session. The app-wide
  // Origin check (requireSameOrigin) runs before this router.
  router.post('/connect', async (req, res) => {
    if (!req.session?.userId) return res.redirect(303, `${frontendOrigin}/login?next=%2Fprofile`);
    const state = randomBytes(32).toString('hex');
    const result = await User.updateOne({ _id: req.session.userId, steamId: null }, {
      $set: {
        steamLinkHash: linkHash(state, req.sessionID),
        steamLinkExpiresAt: new Date(Date.now() + linkLifetime),
      },
    });
    if (!result.matchedCount) return res.redirect(303, frontendOrigin + '/profile');
    return res.redirect(303, signInUrl(frontendOrigin, returnTo(state)));
  });

  // GET /api/steam/callback: where Steam returns the user. Verifies the assertion with
  // Steam, saves the Steam ID, and redirects to the profile with ?steam=linked, expired,
  // in-use (another account has it) or an error result.
  router.get('/callback', async (req, res) => {
    if (!req.session?.userId) return res.redirect(303, frontendOrigin + '/login');
    const finish = result => res.redirect(303, `${frontendOrigin}/profile?steam=${result}`);
    const { state } = req.query;
    if (typeof state !== 'string' || !/^[a-f0-9]{64}$/.test(state) ||
        req.originalUrl.split('?')[0] !== callbackPath) return finish('expired');

    const pending = {
      _id: req.session.userId,
      steamId: null,
      steamLinkHash: linkHash(state, req.sessionID),
      steamLinkExpiresAt: { $gt: new Date() },
    };
    if (!await User.exists(pending)) return finish('expired');
    if (req.query['openid.mode'] === 'cancel') {
      await User.updateOne(pending, { $unset: clearPending });
      return finish('cancelled');
    }
    const steamId = await verifyAssertion(req.query, returnTo(state), fetchSteam);
    if (!steamId) return finish('failed');
    pending.steamLinkExpiresAt.$gt = new Date();
    try {
      const result = await User.updateOne(pending, {
        $set: { steamId },
        $unset: clearPending,
      });
      return finish(result.matchedCount ? 'linked' : 'expired');
    } catch (error) {
      if (error.code === DUPLICATE_KEY && error.keyPattern?.steamId) return finish('in-use');
      throw error;
    }
  });

  // Unlinking also purges every cached Steam document for the user, so Steam
  // data can never outlive the link. The link is removed first: if a purge
  // fails, the caller gets an error and can safely retry, since this is idempotent.
  router.delete('/', requireAuth, async (req, res) => {
    const user = req.session.userId;
    await User.updateOne({ _id: user }, { $unset: { steamId: '', steamSyncStartedAt: '', steamSyncedAt: '', steamPrivacyIssue: '', ...clearPending } });
    await Promise.all([SteamLibrary.deleteMany({ user }), SteamAchievements.deleteMany({ user })]);
    res.sendStatus(204);
  });

  return router;
}

module.exports = { createSteamRouter };
