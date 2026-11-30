const User = require('sidequest-database/models/User');
const { requireAuth } = require('../../src/auth');
const { createSteamRouter } = require('../../src/steam');
const { createUsersRouter } = require('../../src/users');
const {
  createSteamLibraryRouter, createUserAchievementsRouter, createSteamAchievements,
} = require('../../src/steamLibrary');
const { startApi } = require('./api');

const origin = 'http://localhost:5173';
const ALICE_STEAM = '76561198000000001';
const BOB_STEAM = '76561198000000002';

// Starts the real app with the Steam routes for the Steam library and
// achievement tests:
// - /steam: the linking router plus the library router, with Steam enabled and
//   calls going to the fake `steamApi`.
// - /steam-off: the library router again with Steam disabled (no STEAM_API_KEY).
// - /users/...: the users router and the per-game achievements router (#51),
//   sharing the library router's achievement caches.
// - /off/users/:id/games/:gameId/achievements: that router with Steam disabled.
// `now` and `logger` go to the library router. Alice and Bob are signed in once
// here because the auth router rate-limits sign-in attempts.
async function startSteamApi({ steamApi, now, logger }) {
  const steamConfig = { enabled: true };
  Object.defineProperty(steamConfig, 'apiKey', { value: 'test-key', enumerable: false });
  const options = { requireAuth, now, logger };
  const achievements = createSteamAchievements({ steamApi, now, logger });
  const api = await startApi({
    '/steam': [
      createSteamRouter({ requireAuth, frontendOrigin: origin }),
      createSteamLibraryRouter({ ...options, steamConfig, steamApi, achievements }),
    ],
    '/steam-off': createSteamLibraryRouter({ ...options, steamConfig: { enabled: false }, steamApi: null }),
    '/off': createUserAchievementsRouter({ steamConfig: { enabled: false }, steamApi: null, logger }),
    '': [
      createUsersRouter({ requireAuth }),
      createUserAchievementsRouter({ steamConfig, steamApi, achievements, logger }),
    ],
  });
  await User.createIndexes();
  const alice = await api.signIn('alice');
  const bob = await api.signIn('bob');
  return { api, alice, bob };
}

module.exports = { startSteamApi, origin, ALICE_STEAM, BOB_STEAM };
