const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const User = require('sidequest-database/models/User');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const SteamAchievements = require('sidequest-database/models/SteamAchievements');
const { requireAuth } = require('../src/auth');
const { createSteamRouter } = require('../src/steam');
const { createSteamLibraryRouter, SYNC_COOLDOWN_MS } = require('../src/steamLibrary');
const { SteamApiError } = require('../src/steamApi');
const { startApi } = require('./helpers/api');

const origin = 'http://localhost:5173';
const ALICE_STEAM = '76561198000000001';
const BOB_STEAM = '76561198000000002';

let api;
let alice;
let bob;
let clock;
let calls;
let ownedGames; // steamId → games array, or a function returning/throwing
const errors = [];

const fakeSteamApi = {
  async getOwnedGames(steamId) {
    calls.push(steamId);
    const reply = ownedGames[steamId];
    return typeof reply === 'function' ? reply() : reply ?? [];
  },
  async getPlayerSummaries(steamId) {
    calls.push(['summaries', steamId]);
    return typeof summaries === 'function' ? summaries() : summaries;
  },
};
let summaries; // GetPlayerSummaries reply, or a function returning/throwing

const game = (appId, name, playtimeMinutes, lastPlayed) => ({
  appId, name, playtimeMinutes, lastPlayedAt: lastPlayed ? new Date(lastPlayed) : null, iconUrl: `https://icons/${appId}.jpg`,
});

const steamConfig = { enabled: true };
Object.defineProperty(steamConfig, 'apiKey', { value: 'test-key', enumerable: false });

before(async () => {
  const options = { requireAuth, now: () => new Date(clock), logger: { error: (...args) => errors.push(args) } };
  api = await startApi({
    '/steam': [
      createSteamRouter({ requireAuth, frontendOrigin: origin }),
      createSteamLibraryRouter({ ...options, steamConfig, steamApi: fakeSteamApi }),
    ],
    // The same routes with Steam disabled (no STEAM_API_KEY).
    '/steam-off': createSteamLibraryRouter({ ...options, steamConfig: { enabled: false }, steamApi: null }),
  });
  await User.createIndexes();
  // Sign in once: the auth router rate-limits sign-in attempts.
  alice = await api.signIn('alice');
  bob = await api.signIn('bob');
});

after(async () => api?.stop());

beforeEach(async () => {
  await Promise.all([SteamLibrary.deleteMany({}), SteamAchievements.deleteMany({})]);
  clock = Date.parse('2026-11-01T12:00:00Z');
  calls = [];
  summaries = [];
  errors.length = 0;
  ownedGames = {
    [ALICE_STEAM]: [game('620', 'Portal 2', 900, '2026-10-01'), game('400', 'Portal', 300, '2026-10-20'), game('70', 'Half-Life', 300)],
    [BOB_STEAM]: [game('620', 'Portal 2', 5)],
  };
  const clearSync = { steamSyncStartedAt: '', steamSyncedAt: '', steamPrivacyIssue: '' };
  await User.updateOne({ _id: alice.id }, { $set: { steamId: ALICE_STEAM }, $unset: clearSync });
  await User.updateOne({ _id: bob.id }, { $set: { steamId: BOB_STEAM }, $unset: clearSync });
});

const sync = (cookie = alice.cookie) => api.request('/steam/sync', { method: 'POST', cookie });
const library = (query = '', cookie = alice.cookie) => api.request('/steam/library' + query, { cookie });
const advance = ms => { clock += ms; };

test('sync and library require sign-in, and POST requires the Origin check', async () => {
  assert.equal((await api.request('/steam/sync', { method: 'POST' })).status, 401);
  assert.equal((await api.request('/steam/library')).status, 401);
  const crossSite = await fetch(api.base + '/steam/sync', {
    method: 'POST', headers: { Origin: 'https://evil.example', Cookie: alice.cookie },
  });
  assert.equal(crossSite.status, 403);
  assert.deepEqual(calls, []);
});

test('answers 503 STEAM_UNAVAILABLE when Steam is not configured', async () => {
  for (const [method, path] of [['POST', '/steam-off/sync'], ['GET', '/steam-off/library']]) {
    const result = await api.request(path, { method, cookie: alice.cookie });
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, 'STEAM_UNAVAILABLE');
  }
});

test('answers 409 STEAM_NOT_LINKED without a linked Steam account', async () => {
  await User.updateOne({ _id: alice.id }, { $unset: { steamId: '' } });
  for (const result of [await sync(), await library()]) {
    assert.equal(result.status, 409);
    assert.equal(result.body.error.code, 'STEAM_NOT_LINKED');
  }
  assert.deepEqual(calls, []);
});

test('sync caches owned games; library returns them by playtime, paginated', async () => {
  const synced = await sync();
  assert.equal(synced.status, 200);
  assert.deepEqual(synced.body, { syncedAt: new Date(clock).toISOString(), gameCount: 3 });
  assert.deepEqual(calls, [ALICE_STEAM]);

  const first = await library('?limit=2');
  assert.equal(first.status, 200);
  // Ties on playtime fall back to name: Half-Life before Portal.
  assert.deepEqual(first.body.games.map(item => item.appId), ['620', '70']);
  assert.equal(first.body.total, 3);
  assert.equal(first.body.pages, 2);
  assert.equal(first.body.syncedAt, new Date(clock).toISOString());
  assert.deepEqual(first.body.games[0], {
    appId: '620', name: 'Portal 2', playtimeMinutes: 900, lastPlayedAt: '2026-10-01T00:00:00.000Z',
    iconUrl: 'https://icons/620.jpg', fetchedAt: new Date(clock).toISOString(),
  });
  assert.equal(first.body.games[1].lastPlayedAt, null);
  assert.deepEqual((await library('?limit=2&page=2')).body.games.map(item => item.appId), ['400']);
});

test('library sorts by name and by most recently played', async () => {
  await sync();
  assert.deepEqual((await library('?sort=name')).body.games.map(item => item.name), ['Half-Life', 'Portal', 'Portal 2']);
  assert.deepEqual((await library('?sort=recent')).body.games.map(item => item.appId), ['400', '620', '70']);
});

test('library rejects bad query parameters', async () => {
  for (const query of ['?sort=price', '?page=0', '?limit=101', '?limit=abc', '?sort=name&sort=playtime']) {
    const result = await library(query);
    assert.equal(result.status, 400, query);
    assert.equal(result.body.error.code, 'INVALID_QUERY');
  }
});

test('library is empty before the first sync', async () => {
  assert.deepEqual((await library()).body, { games: [], total: 0, page: 1, pages: 0, syncedAt: null });
});

test('re-syncing updates playtime, drops games no longer owned and leaves other users alone', async () => {
  await sync();
  await sync(bob.cookie);
  advance(SYNC_COOLDOWN_MS);
  ownedGames[ALICE_STEAM] = [game('620', 'Portal 2', 950, '2026-10-30'), game('220', 'Half-Life 2', 10)];
  assert.equal((await sync()).body.gameCount, 2);

  const { body } = await library();
  assert.deepEqual(body.games.map(item => [item.appId, item.playtimeMinutes]), [['620', 950], ['220', 10]]);
  assert.equal(await SteamLibrary.countDocuments({ user: alice.id, appId: '620' }), 1);
  assert.deepEqual((await library('', bob.cookie)).body.games.map(item => item.appId), ['620']);
});

test('a library that became empty is cleared', async () => {
  await sync();
  advance(SYNC_COOLDOWN_MS);
  ownedGames[ALICE_STEAM] = [];
  assert.equal((await sync()).body.gameCount, 0);
  assert.equal((await library()).body.total, 0);
});

test('a second sync within the cooldown answers 429 with retryAfter and does not call Steam', async () => {
  await sync();
  advance(60 * 1000);
  const response = await fetch(api.base + '/steam/sync', { method: 'POST', headers: { Origin: origin, Cookie: alice.cookie } });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '240');
  const body = await response.json();
  assert.equal(body.error.code, 'STEAM_SYNC_COOLDOWN');
  assert.equal(body.error.retryAfter, 240);
  assert.deepEqual(calls, [ALICE_STEAM]);

  assert.equal((await sync(bob.cookie)).status, 200, 'the cooldown is per user');
  advance(SYNC_COOLDOWN_MS - 60 * 1000);
  assert.equal((await sync()).status, 200);
});

test('concurrent syncs call Steam once', async () => {
  const results = await Promise.all([sync(), sync(), sync()]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 429, 429]);
  assert.deepEqual(calls, [ALICE_STEAM]);
});

const privateOwnedGames = () => {
  throw new SteamApiError('STEAM_PROFILE_PRIVATE', 'This Steam profile\'s game details are not public.');
};
const player = visibility => [{ steamId: ALICE_STEAM, personaName: 'alice', avatarUrl: '', profileUrl: '', visibility }];

test('a private profile answers 403 and releases the cooldown so the user can retry', async () => {
  await sync();
  advance(SYNC_COOLDOWN_MS);
  ownedGames[ALICE_STEAM] = privateOwnedGames;
  summaries = player('private');
  const failed = await sync();
  assert.equal(failed.status, 403);
  assert.equal(failed.body.error.code, 'STEAM_PROFILE_PRIVATE');
  assert.equal(failed.body.error.privacy, 'profile');
  assert.match(failed.body.error.message, /"My profile" and "Game details" to Public/);
  assert.deepEqual(calls.slice(-1), [['summaries', ALICE_STEAM]]);

  const blocked = await library();
  assert.equal(blocked.status, 403, 'the library stays hidden until a sync succeeds');
  assert.deepEqual(blocked.body.error, failed.body.error);
  assert.equal(await SteamLibrary.countDocuments({ user: alice.id }), 3, 'the cache is kept for when the user fixes it');

  ownedGames[ALICE_STEAM] = [game('620', 'Portal 2', 1)];
  assert.equal((await sync()).status, 200, 'no cooldown after fixing the profile');
  assert.equal((await library()).body.total, 1, 'a successful sync clears the privacy flag');
});

test('a public profile with private game details names the game-details setting', async () => {
  ownedGames[ALICE_STEAM] = privateOwnedGames;
  summaries = player('public');
  const failed = await sync();
  assert.equal(failed.status, 403);
  assert.equal(failed.body.error.privacy, 'gameDetails');
  assert.match(failed.body.error.message, /set "Game details" to Public/);
  assert.equal((await library()).body.error.privacy, 'gameDetails');
});

test('the privacy check handles a missing player and a failed GetPlayerSummaries', async () => {
  ownedGames[ALICE_STEAM] = privateOwnedGames;
  const cases = [
    [[], 'profile'], // Steam returned no player it can see: treat the whole profile as private.
    [() => { throw new SteamApiError('STEAM_UNAVAILABLE', 'Steam timed out.'); }, 'gameDetails'],
  ];
  for (const [reply, expected] of cases) {
    summaries = reply;
    const failed = await sync();
    assert.equal(failed.status, 403);
    assert.equal(failed.body.error.privacy, expected);
  }
});

test('a successful sync never calls GetPlayerSummaries', async () => {
  await sync();
  assert.deepEqual(calls, [ALICE_STEAM]);
});

test('disconnecting clears the privacy flag', async () => {
  ownedGames[ALICE_STEAM] = privateOwnedGames;
  await sync();
  await api.request('/steam', { method: 'DELETE', cookie: alice.cookie });
  await User.updateOne({ _id: alice.id }, { $set: { steamId: ALICE_STEAM } });
  assert.equal((await library()).status, 200);
});

test('Steam outages and rate limits keep the cooldown and the cache', async () => {
  await sync();
  for (const [error, status, retryAfter] of [
    [new SteamApiError('STEAM_UNAVAILABLE', 'Steam timed out.'), 503, null],
    [new SteamApiError('STEAM_RATE_LIMITED', 'Steam is rate limiting requests.', { retryAfterSeconds: 30 }), 429, '30'],
  ]) {
    advance(SYNC_COOLDOWN_MS);
    ownedGames[ALICE_STEAM] = () => { throw error; };
    const response = await fetch(api.base + '/steam/sync', { method: 'POST', headers: { Origin: origin, Cookie: alice.cookie } });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('retry-after'), retryAfter);
    assert.equal((await response.json()).error.code, error.code);
    assert.equal((await sync()).body.error.code, 'STEAM_SYNC_COOLDOWN');
    assert.equal((await library()).body.total, 3);
  }
});

test('a rejected API key is logged and reported to the client as STEAM_UNAVAILABLE', async () => {
  ownedGames[ALICE_STEAM] = () => { throw new SteamApiError('STEAM_BAD_KEY', 'Steam rejected the API key.'); };
  const result = await sync();
  assert.equal(result.status, 503);
  assert.deepEqual(result.body.error, { code: 'STEAM_UNAVAILABLE', message: 'Steam is unavailable right now.' });
  assert.equal(errors.length, 1);
});

test('disconnecting during a sync leaves no cached library behind', async () => {
  ownedGames[ALICE_STEAM] = async () => {
    await api.request('/steam', { method: 'DELETE', cookie: alice.cookie });
    return [game('620', 'Portal 2', 900)];
  };
  const result = await sync();
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'STEAM_NOT_LINKED');
  assert.equal(await SteamLibrary.countDocuments({ user: alice.id }), 0);
});

test('disconnecting clears the cache and the sync cooldown', async () => {
  await sync();
  assert.equal((await api.request('/steam', { method: 'DELETE', cookie: alice.cookie })).status, 204);
  assert.equal(await SteamLibrary.countDocuments({ user: alice.id }), 0);
  await User.updateOne({ _id: alice.id }, { $set: { steamId: ALICE_STEAM } });
  assert.equal((await library()).body.syncedAt, null);
  assert.equal((await sync()).status, 200, 'relinking does not inherit the old cooldown');
});
