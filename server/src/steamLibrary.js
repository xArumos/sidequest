const { Router } = require('express');
const User = require('sidequest-database/models/User');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const SteamAchievements = require('sidequest-database/models/SteamAchievements');
const { matchSteamLibrary } = require('sidequest-database/steamMatch');
const { HttpError, intParam, textParam, objectIdParam } = require('./http');
const { requireSteamApiKey, isSteamEnabled } = require('./steamConfig');
const { SteamApiError } = require('./steamApi');
const { findUser } = require('./users');
const { assertCanViewActivity } = require('./visibility');

// Steam library routes (PBI-24), mounted beside the linking router at /api/steam.
// Steam code stays isolated here: nothing outside Steam features depends on it,
// and without STEAM_API_KEY these routes answer 503 while the rest of the API runs.

const SYNC_COOLDOWN_MS = 5 * 60 * 1000;
const ACHIEVEMENTS_TTL_MS = 60 * 60 * 1000;
const SCHEMA_TTL_MS = 24 * 60 * 60 * 1000;
// Achievement schemas are the same for every user, so they are cached in memory
// per app ID. The cache is bounded; the oldest entry goes first.
const SCHEMA_CACHE_MAX = 500;
// When an expired schema can't be refreshed, the old one is kept and retried
// after this delay rather than on every request, so an outage doesn't spend quota.
const SCHEMA_RETRY_MS = 5 * 60 * 1000;
const APP_ID = /^\d{1,10}$/;

const SORTS = {
  playtime: { playtimeMinutes: -1, name: 1, appId: 1 },
  name: { name: 1, appId: 1 },
  recent: { lastPlayedAt: -1, playtimeMinutes: -1, appId: 1 },
};

// Failures the user can fix and retry straight away, so they release the
// cooldown. Outages, rate limits and a bad key keep it, which protects the
// shared API key's quota from a user hammering "Sync".
const RELEASES_COOLDOWN = new Set(['STEAM_PROFILE_PRIVATE']);

// Failures that still let a route serve expired cached data, marked stale.
const SERVES_STALE = new Set(['STEAM_UNAVAILABLE', 'STEAM_RATE_LIMITED', 'STEAM_BAD_KEY']);

function libraryItem(entry) {
  return {
    appId: entry.appId,
    name: entry.name ?? '',
    playtimeMinutes: entry.playtimeMinutes ?? 0,
    lastPlayedAt: entry.lastPlayedAt ?? null,
    iconUrl: entry.iconUrl ?? '',
    // The matching SideQuest game (PBI-25), or null when none matched or several might.
    gameId: entry.gameId ? String(entry.gameId) : null,
    matchMethod: entry.gameId ? entry.matchMethod ?? null : null,
    fetchedAt: entry.fetchedAt,
  };
}

// Achievement progress merged with display names and icons. Without a schema
// (Steam didn't send one), only unlocked achievements are listed, by API name.
// A locked hidden achievement keeps its secret: no name or description.
function achievementsView(cached, schema, stale) {
  const unlockedAt = new Map(cached.unlocked.map(entry => [entry.apiName, entry.unlockedAt ?? null]));
  const achievements = schema
    ? schema.map(entry => {
      const unlocked = unlockedAt.has(entry.apiName);
      const secret = entry.hidden && !unlocked;
      return {
        apiName: entry.apiName,
        name: secret ? 'Hidden achievement' : entry.displayName,
        description: secret ? '' : entry.description,
        iconUrl: unlocked ? entry.iconUrl : entry.iconGrayUrl || entry.iconUrl,
        hidden: entry.hidden,
        unlocked,
        unlockedAt: unlocked ? unlockedAt.get(entry.apiName) : null,
      };
    })
    : cached.unlocked.map(entry => ({
      apiName: entry.apiName, name: entry.apiName, description: '', iconUrl: '',
      hidden: false, unlocked: true, unlockedAt: entry.unlockedAt ?? null,
    }));
  return {
    appId: cached.appId,
    unlocked: cached.unlocked.length,
    total: cached.total,
    hasAchievements: cached.total > 0,
    achievements,
    fetchedAt: cached.fetchedAt,
    stale,
  };
}

// What a private Steam profile answers, with the setting the user must change.
// `privacy` lets the UI show the right instructions and a "Try again" button.
const PRIVACY_HELP = {
  profile: 'Your Steam profile is private. In Steam, open Edit Profile → Privacy Settings, set "My profile" and "Game details" to Public, then try again.',
  gameDetails: 'Your Steam game details are private. In Steam, open Edit Profile → Privacy Settings, set "Game details" to Public, then try again.',
};
function sendPrivateProfile(res, privacy) {
  return res.status(403).json({ error: { code: 'STEAM_PROFILE_PRIVATE', message: PRIVACY_HELP[privacy], privacy } });
}

// A boolean query flag: 1/true or 0/false, absent meaning false.
function flagParam(query, name) {
  const value = textParam(query, name, { max: 5 });
  if (!['', '0', '1', 'false', 'true'].includes(value)) {
    throw new HttpError(400, 'INVALID_QUERY', `${name} must be 1 or 0.`);
  }
  return value === '1' || value === 'true';
}

const notLinked = () => new HttpError(409, 'STEAM_NOT_LINKED', 'Link a Steam account first.');

// Achievement progress for one user and owned game, shared by
// GET /api/steam/achievements/:appId and GET /api/users/:id/games/:gameId/achievements
// so both use the same caches. Build it once per app: the schema cache lives here.
//
// Progress is cached per user and game in SteamAchievements for `achievementsTtlMs`;
// schemas are cached in memory per app for `schemaTtlMs`.
function createSteamAchievements({
  steamApi, achievementsTtlMs = ACHIEVEMENTS_TTL_MS, schemaTtlMs = SCHEMA_TTL_MS,
  now = () => new Date(), logger = console,
}) {
  const schemas = new Map(); // appId → { achievements: Array|null, expiresAt: number }

  // The app's achievement schema, or null when it has none or Steam failed.
  // A game without achievements is cached like any schema; a failure is not.
  async function achievementSchema(appId) {
    const hit = schemas.get(appId);
    if (hit && hit.expiresAt > now().getTime()) return hit.achievements;
    let achievements = null;
    try {
      achievements = (await steamApi.getSchemaForGame(appId)).achievements;
    } catch (error) {
      if (!(error instanceof SteamApiError)) throw error;
      if (error.code !== 'STEAM_NO_DATA') {
        if (!hit) return null;
        hit.expiresAt = now().getTime() + SCHEMA_RETRY_MS;
        return hit.achievements;
      }
    }
    schemas.delete(appId);
    schemas.set(appId, { achievements, expiresAt: now().getTime() + schemaTtlMs });
    if (schemas.size > SCHEMA_CACHE_MAX) schemas.delete(schemas.keys().next().value);
    return achievements;
  }

  // Progress from Steam. A game without achievements is { unlocked: [], total: 0 }, not an error.
  async function fetchProgress(steamId, appId) {
    try {
      const { unlocked, total } = await steamApi.getPlayerAchievements(steamId, appId);
      return { unlocked, total };
    } catch (error) {
      if (error instanceof SteamApiError && error.code === 'STEAM_NO_DATA') return { unlocked: [], total: 0 };
      throw error;
    }
  }

  /**
   * The achievementsView() body for `user` (a lean User with `_id` and `steamId`)
   * on `appId`, which the caller has checked is in their synced library.
   * Expired progress is refreshed from Steam; if that fails with an outage, rate
   * limit or bad key, the expired copy is served with `stale: true`.
   * @throws {SteamApiError} when Steam fails and nothing usable is cached
   * @throws {HttpError} 409 STEAM_NOT_LINKED if Steam was disconnected meanwhile
   */
  async function load(user, appId) {
    let cached = await SteamAchievements.findOne({ user: user._id, appId }).lean();
    let stale = false;
    if (!cached || now() - cached.fetchedAt >= achievementsTtlMs) {
      try {
        const progress = await fetchProgress(user.steamId, appId);
        cached = await SteamAchievements.findOneAndUpdate(
          { user: user._id, appId },
          { $set: { ...progress, fetchedAt: now() } },
          { upsert: true, returnDocument: 'after' },
        ).lean();
        // As with sync: if Steam was disconnected meanwhile, don't resurrect the cache.
        if (!await User.exists({ _id: user._id, steamId: user.steamId })) {
          await SteamAchievements.deleteMany({ user: user._id });
          throw notLinked();
        }
      } catch (error) {
        if (!(error instanceof SteamApiError)) throw error;
        if (!cached || !SERVES_STALE.has(error.code)) throw error;
        if (error.code === 'STEAM_BAD_KEY') logger.error('Steam rejected the configured API key:', error.message);
        stale = true;
      }
    }

    const schema = cached.total > 0 ? await achievementSchema(appId) : null;
    return achievementsView(cached, schema, stale);
  }

  return { load };
}

/**
 * @param {object} options
 * @param {Function} options.requireAuth
 * @param {{ enabled: boolean, apiKey?: string }} options.steamConfig config.steam
 * @param {{ getOwnedGames: Function }|null} options.steamApi from createSteamApi(); null when Steam is disabled
 * @param {number} [options.cooldownMs] minimum time between a user's syncs
 * @param {() => Date} [options.now]
 * @param {{ load: Function }} [options.achievements] from createSteamAchievements(); share one
 *   with createUserAchievementsRouter so both use the same caches
 */
function createSteamLibraryRouter({
  requireAuth, steamConfig, steamApi, cooldownMs = SYNC_COOLDOWN_MS, achievementsTtlMs = ACHIEVEMENTS_TTL_MS,
  schemaTtlMs = SCHEMA_TTL_MS, now = () => new Date(), logger = console,
  achievements = createSteamAchievements({ steamApi, achievementsTtlMs, schemaTtlMs, now, logger }),
}) {
  const router = Router();
  const steamEnabled = requireSteamApiKey(steamConfig);


  async function linkedUser(userId) {
    const user = await User.findById(userId).select('+steamId +steamSyncStartedAt +steamSyncedAt +steamPrivacyIssue').lean();
    if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in.');
    if (!user.steamId) throw notLinked();
    return user;
  }

  // GetOwnedGames can't tell a private profile from a public profile with private
  // game details, so ask GetPlayerSummaries, whose communityvisibilitystate can.
  // Only called after a private-profile failure, so normal syncs cost one call.
  async function privacyIssue(steamId) {
    try {
      const [player] = await steamApi.getPlayerSummaries(steamId);
      return player && player.visibility === 'public' ? 'gameDetails' : 'profile';
    } catch (error) {
      if (!(error instanceof SteamApiError)) throw error;
      return 'gameDetails'; // The owned-games check already failed; that is the setting to fix either way.
    }
  }

  function sendSteamError(res, error) {
    if (error.code === 'STEAM_BAD_KEY') {
      // An operator problem: log it, but don't tell clients about the key.
      logger.error('Steam rejected the configured API key:', error.message);
      return res.status(503).json({ error: { code: 'STEAM_UNAVAILABLE', message: 'Steam is unavailable right now.' } });
    }
    if (error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  }

  // Fetch the user's owned games from Steam and replace their cached library.
  router.post('/sync', requireAuth, steamEnabled, async (req, res) => {
    const userId = req.session.userId;
    const user = await linkedUser(userId);
    const startedAt = now();

    // Claim the sync atomically, so concurrent requests can't both call Steam.
    const claimed = await User.findOneAndUpdate(
      {
        _id: userId,
        steamId: user.steamId,
        $or: [{ steamSyncStartedAt: null }, { steamSyncStartedAt: { $lte: new Date(startedAt - cooldownMs) } }],
      },
      { $set: { steamSyncStartedAt: startedAt } },
    ).select('+steamSyncStartedAt').lean();
    if (!claimed) {
      const last = user.steamSyncStartedAt ? user.steamSyncStartedAt.getTime() : startedAt.getTime();
      const retryAfter = Math.max(1, Math.ceil((last + cooldownMs - startedAt.getTime()) / 1000));
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: { code: 'STEAM_SYNC_COOLDOWN', message: 'Your Steam library was synced recently. Try again later.', retryAfter },
      });
    }

    let games;
    try {
      games = await steamApi.getOwnedGames(user.steamId);
    } catch (error) {
      if (error instanceof SteamApiError && error.code === 'STEAM_PROFILE_PRIVATE') {
        const privacy = await privacyIssue(user.steamId);
        await User.updateOne({ _id: userId, steamId: user.steamId }, { $set: { steamPrivacyIssue: privacy } });
        error.privacy = privacy;
      }
      if (!(error instanceof SteamApiError) || RELEASES_COOLDOWN.has(error.code)) {
        const previous = claimed.steamSyncStartedAt;
        await User.updateOne(
          { _id: userId, steamSyncStartedAt: startedAt },
          previous ? { $set: { steamSyncStartedAt: previous } } : { $unset: { steamSyncStartedAt: '' } },
        );
      }
      if (error.privacy) return sendPrivateProfile(res, error.privacy);
      if (error instanceof SteamApiError) return sendSteamError(res, error);
      throw error;
    }

    const fetchedAt = now();
    if (games.length) {
      await SteamLibrary.bulkWrite(games.map(game => ({
        updateOne: {
          filter: { user: userId, appId: game.appId },
          update: {
            $set: {
              name: game.name,
              playtimeMinutes: game.playtimeMinutes,
              lastPlayedAt: game.lastPlayedAt,
              iconUrl: game.iconUrl,
              fetchedAt,
            },
            $setOnInsert: { gameId: null, matchMethod: null },
          },
          upsert: true,
        },
      })), { ordered: false });
    }
    // Games this sync didn't touch are no longer owned (refunded, removed or hidden).
    await SteamLibrary.deleteMany({ user: userId, fetchedAt: { $lt: fetchedAt } });
    // Re-match the whole library, so games added to the catalog since the last
    // sync get linked. At most two Game queries and one bulkWrite.
    const matches = await matchSteamLibrary(userId);

    // If the user disconnected Steam while we waited on it, the purge already
    // ran, so drop what this sync just wrote rather than resurrecting it.
    const stillLinked = await User.findOneAndUpdate(
      { _id: userId, steamId: user.steamId },
      { $set: { steamSyncedAt: fetchedAt }, $unset: { steamPrivacyIssue: '' } },
    ).lean();
    if (!stillLinked) {
      await SteamLibrary.deleteMany({ user: userId });
      throw notLinked();
    }

    return res.json({ syncedAt: fetchedAt, gameCount: games.length, matchedCount: matches.matched.length });
  });

  // The cached library. Never calls Steam.
  router.get('/library', requireAuth, steamEnabled, async (req, res) => {
    const user = await linkedUser(req.session.userId);
    // Until a sync succeeds again, the cache may be out of date with what the user now hides.
    if (user.steamPrivacyIssue) return sendPrivateProfile(res, user.steamPrivacyIssue);
    const sort = textParam(req.query, 'sort') || 'playtime';
    if (!Object.hasOwn(SORTS, sort)) {
      throw new HttpError(400, 'INVALID_QUERY', `sort must be one of: ${Object.keys(SORTS).join(', ')}.`);
    }
    const page = intParam(req.query, 'page', { fallback: 1, min: 1, max: 100000 });
    const limit = intParam(req.query, 'limit', { fallback: 20, min: 1, max: 100 });
    const unmatched = flagParam(req.query, 'unmatched');
    const unplayed = flagParam(req.query, 'unplayed');
    if (unmatched && unplayed) throw new HttpError(400, 'INVALID_QUERY', 'Use unmatched or unplayed, not both.');

    const filter = { user: user._id };
    if (unmatched) filter.gameId = null;
    // Matched games never played: candidates for the backlog (#90).
    if (unplayed) Object.assign(filter, { gameId: { $ne: null }, playtimeMinutes: 0 });
    const [entries, total] = await Promise.all([
      SteamLibrary.find(filter).sort(SORTS[sort]).skip((page - 1) * limit).limit(limit).lean(),
      SteamLibrary.countDocuments(filter),
    ]);
    res.json({
      games: entries.map(libraryItem),
      total,
      page,
      pages: Math.ceil(total / limit),
      syncedAt: user.steamSyncedAt ?? null,
    });
  });

  // The user's achievement progress for one owned game, merged with display
  // names and icons. Fetched lazily and cached per user and game for an hour.
  router.get('/achievements/:appId', requireAuth, steamEnabled, async (req, res) => {
    const { appId } = req.params;
    if (!APP_ID.test(appId)) throw new HttpError(400, 'INVALID_ID', 'That Steam app ID is not valid.');
    const user = await linkedUser(req.session.userId);
    // Like /library: once a sync has found the profile private, cached progress
    // stays hidden until a sync succeeds again.
    if (user.steamPrivacyIssue) return sendPrivateProfile(res, user.steamPrivacyIssue);
    // Only games in the synced library, so this can't be used to call Steam for arbitrary apps.
    if (!await SteamLibrary.exists({ user: user._id, appId })) {
      throw new HttpError(404, 'STEAM_GAME_NOT_OWNED', 'This game is not in your synced Steam library.');
    }

    let body;
    try {
      body = await achievements.load(user, appId);
    } catch (error) {
      if (error instanceof SteamApiError) return sendSteamError(res, error);
      throw error;
    }
    res.json(body);
  });

  return router;
}

const MAX_BATCH_GAMES = 50;
const BATCH_CONCURRENCY = 4;

// Runs `task` on every item with at most `limit` running at once, in input order.
async function mapLimit(items, limit, task) {
  const results = Array.from({ length: items.length });
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// `?gameIds=a,b,c`: 1 to 50 distinct game ids, or 400.
function gameIdsParam(query) {
  const raw = textParam(query, 'gameIds', { max: MAX_BATCH_GAMES * 25 });
  const ids = [...new Set(raw.split(',').map(id => id.trim()).filter(Boolean))];
  if (!ids.length || ids.length > MAX_BATCH_GAMES) {
    throw new HttpError(400, 'INVALID_QUERY', `gameIds must list 1 to ${MAX_BATCH_GAMES} game ids.`);
  }
  return ids.map(id => objectIdParam(id, 'game id'));
}

/**
 * The user achievement routes (#51, #53, PBI-26): a user's achievement
 * progress keyed by SideQuest game, for game pages and profiles. Mount at /api.
 *
 * - GET /users/:id/games/:gameId/achievements: one game, `{ achievements }`
 *   in the same shape as GET /api/steam/achievements/:appId.
 * - GET /users/:id/achievements?gameIds=a,b,c: up to 50 games, as
 *   `{ achievements: { [gameId]: { unlocked, total, hasAchievements, stale? } } }`.
 *   Games with no matched Steam app, or whose progress Steam failed to give, are left out.
 *
 * Public, but behind the owner's activity visibility (403 ACTIVITY_PRIVATE).
 * Both answer with nothing to show (`null`, or `{}` for the batch) instead of
 * an error when Steam is not configured, the owner has not linked Steam, or
 * their last sync found the Steam profile private. If Steam fails and nothing
 * is cached, the single route answers `{ achievements: null, unavailable: true }`,
 * so a game page never breaks because of Steam.
 * @param {object} options
 * @param {{ enabled: boolean, apiKey?: string }} options.steamConfig
 * @param {object|null} options.steamApi
 * @param {{ load: Function }} [options.achievements] shared with createSteamLibraryRouter
 */
function createUserAchievementsRouter({
  steamConfig, steamApi, logger = console,
  achievements = createSteamAchievements({ steamApi, logger }),
}) {
  const router = Router();
  const enabled = isSteamEnabled(steamConfig) && Boolean(steamApi);

  // The owner if the viewer may see their activity and there is Steam progress
  // to show, or null. Throws 404 for an unknown user and 403 ACTIVITY_PRIVATE.
  async function steamOwner(req) {
    const owner = await findUser(req.params.id, '+steamId +steamPrivacyIssue');
    await assertCanViewActivity(req.session?.userId, owner);
    return enabled && owner.steamId && !owner.steamPrivacyIssue ? owner : null;
  }

  // Progress for one app, or `{ hidden: true }` when there is nothing to show
  // and `{ unavailable: true }` when Steam failed with nothing cached.
  async function loadProgress(owner, appId) {
    try {
      return { progress: await achievements.load(owner, appId) };
    } catch (error) {
      // Disconnected while we fetched: the same as never linked.
      if (error instanceof HttpError && error.code === 'STEAM_NOT_LINKED') return { hidden: true };
      if (!(error instanceof SteamApiError)) throw error;
      // Steam now says the profile is private: the owner hid it, so show nothing.
      if (error.code === 'STEAM_PROFILE_PRIVATE') return { hidden: true };
      if (error.code === 'STEAM_BAD_KEY') logger.error('Steam rejected the configured API key:', error.message);
      return { unavailable: true };
    }
  }

  router.get('/users/:id/games/:gameId/achievements', async (req, res) => {
    const gameId = objectIdParam(req.params.gameId, 'game id');
    const owner = await steamOwner(req);
    if (!owner) return res.json({ achievements: null });

    // Several Steam apps can match one game (editions, re-releases): show the most played.
    const entry = await SteamLibrary.findOne({ user: owner._id, gameId })
      .sort({ playtimeMinutes: -1, appId: 1 }).select('appId').lean();
    if (!entry) return res.json({ achievements: null });

    const { progress, unavailable } = await loadProgress(owner, entry.appId);
    if (progress) return res.json({ achievements: progress });
    return res.json(unavailable ? { achievements: null, unavailable: true } : { achievements: null });
  });

  router.get('/users/:id/achievements', async (req, res) => {
    const gameIds = gameIdsParam(req.query);
    const owner = await steamOwner(req);
    if (!owner) return res.json({ achievements: {} });

    // As above, the most played matching app for each game.
    const entries = await SteamLibrary.find({ user: owner._id, gameId: { $in: gameIds } })
      .sort({ playtimeMinutes: -1, appId: 1 }).select('appId gameId').lean();
    const appIds = new Map();
    for (const entry of entries) {
      const key = String(entry.gameId);
      if (!appIds.has(key)) appIds.set(key, entry.appId);
    }

    const games = [...appIds];
    const results = await mapLimit(games, BATCH_CONCURRENCY, ([, appId]) => loadProgress(owner, appId));
    const body = {};
    games.forEach(([gameId], index) => {
      const { progress } = results[index];
      if (!progress) return;
      const { unlocked, total, hasAchievements, stale } = progress;
      body[gameId] = { unlocked, total, hasAchievements, ...(stale && { stale }) };
    });
    return res.json({ achievements: body });
  });

  return router;
}

module.exports = {
  createSteamLibraryRouter, createUserAchievementsRouter, createSteamAchievements, SYNC_COOLDOWN_MS, ACHIEVEMENTS_TTL_MS, SCHEMA_TTL_MS, SCHEMA_RETRY_MS,
  MAX_BATCH_GAMES,
};
