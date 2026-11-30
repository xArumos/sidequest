const { Router } = require('express');
const User = require('sidequest-database/models/User');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const { matchSteamLibrary } = require('sidequest-database/steamMatch');
const { HttpError, intParam, textParam } = require('./http');
const { requireSteamApiKey } = require('./steamConfig');
const { SteamApiError } = require('./steamApi');

// Steam library routes (PBI-24), mounted beside the linking router at /api/steam.
// Steam code stays isolated here: nothing outside Steam features depends on it,
// and without STEAM_API_KEY these routes answer 503 while the rest of the API runs.

const SYNC_COOLDOWN_MS = 5 * 60 * 1000;

const SORTS = {
  playtime: { playtimeMinutes: -1, name: 1, appId: 1 },
  name: { name: 1, appId: 1 },
  recent: { lastPlayedAt: -1, playtimeMinutes: -1, appId: 1 },
};

// Failures the user can fix and retry straight away, so they release the
// cooldown. Outages, rate limits and a bad key keep it, which protects the
// shared API key's quota from a user hammering "Sync".
const RELEASES_COOLDOWN = new Set(['STEAM_PROFILE_PRIVATE']);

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

// What a private Steam profile answers, with the setting the user must change.
// `privacy` lets the UI show the right instructions and a "Try again" button.
const PRIVACY_HELP = {
  profile: 'Your Steam profile is private. In Steam, open Edit Profile → Privacy Settings, set "My profile" and "Game details" to Public, then try again.',
  gameDetails: 'Your Steam game details are private. In Steam, open Edit Profile → Privacy Settings, set "Game details" to Public, then try again.',
};
function sendPrivateProfile(res, privacy) {
  return res.status(403).json({ error: { code: 'STEAM_PROFILE_PRIVATE', message: PRIVACY_HELP[privacy], privacy } });
}

const notLinked = () => new HttpError(409, 'STEAM_NOT_LINKED', 'Link a Steam account first.');

/**
 * @param {object} options
 * @param {Function} options.requireAuth
 * @param {{ enabled: boolean, apiKey?: string }} options.steamConfig config.steam
 * @param {{ getOwnedGames: Function }|null} options.steamApi from createSteamApi(); null when Steam is disabled
 * @param {number} [options.cooldownMs] minimum time between a user's syncs
 * @param {() => Date} [options.now]
 */
function createSteamLibraryRouter({
  requireAuth, steamConfig, steamApi, cooldownMs = SYNC_COOLDOWN_MS, now = () => new Date(), logger = console,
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
    const unmatched = textParam(req.query, 'unmatched', { max: 5 });
    if (!['', '0', '1', 'false', 'true'].includes(unmatched)) {
      throw new HttpError(400, 'INVALID_QUERY', 'unmatched must be 1 or 0.');
    }

    const filter = { user: user._id };
    if (unmatched === '1' || unmatched === 'true') filter.gameId = null;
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

  return router;
}

module.exports = { createSteamLibraryRouter, SYNC_COOLDOWN_MS };
