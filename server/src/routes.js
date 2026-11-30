const { createGamesRouter } = require('./games');
const { createLogsRouter } = require('./logs');
const { createUsersRouter } = require('./users');
const { createFeedRouter } = require('./feed');
const { createDevelopersRouter } = require('./developers');
const { createAdminRouter } = require('./admin');
const { createAccountRouter } = require('./account');
const { createSteamRouter } = require('./steam');
const { createSteamLibraryRouter, createUserAchievementsRouter, createSteamAchievements } = require('./steamLibrary');

// Every feature router, keyed by its mount path under /api. src/index.js and the e2e
// server (test/e2e/server.js) both mount this one table, so a router added here is
// served by both. Routers that span several top-level paths share the '' key as one
// list: an object literal with two '' keys would silently keep only the last.
// `revokeUserSessions` and `secureCookies` are for account deletion (see account.js).
// Steam is optional: without `steamConfig`/`steamApi` the Steam data routes answer
// 503 STEAM_UNAVAILABLE, linking still works (it needs no API key), and
// /users/:id/games/:gameId/achievements answers { achievements: null }.
// `fetchSteam` replaces fetch for Steam's OpenID check; only the e2e server sets it.
function createApiRouters({
  requireAuth, rankingMinCount, revokeUserSessions, secureCookies,
  frontendOrigin, steamConfig = { enabled: false }, steamApi = null, fetchSteam,
}) {
  // One achievements cache for both achievement routes.
  const achievements = createSteamAchievements({ steamApi });
  return {
    '/games': createGamesRouter({ rankingMinCount }),
    '/steam': [
      createSteamRouter({ requireAuth, frontendOrigin, steamConfig, steamApi, ...(fetchSteam && { fetchSteam }) }),
      createSteamLibraryRouter({ requireAuth, steamConfig, steamApi, achievements }),
    ],
    '/feed': createFeedRouter({ requireAuth }),
    // These span /games/:id/..., /logs, /me, /users, /users/me, and /dev, so they mount at /api itself.
    '': [
      createLogsRouter({ requireAuth }),
      createUsersRouter({ requireAuth }),
      createUserAchievementsRouter({ steamConfig, steamApi, achievements }),
      createDevelopersRouter({ requireAuth }),
      createAccountRouter({ requireAuth, revokeUserSessions, secureCookies }),
    ],
    '/admin': createAdminRouter({ requireAuth }),
  };
}

module.exports = { createApiRouters };
