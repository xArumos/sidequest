const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const User = require('sidequest-database/models/User');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const SteamAchievements = require('sidequest-database/models/SteamAchievements');
const { ACHIEVEMENTS_TTL_MS, SCHEMA_TTL_MS, SCHEMA_RETRY_MS } = require('../src/steamLibrary');
const { SteamApiError } = require('../src/steamApi');
const { startSteamApi, ALICE_STEAM, BOB_STEAM } = require('./helpers/steam');

let api;
let alice;
let bob;
let clock;
let calls;
let progress; // steamId → result, or a function returning/throwing
let schema; // result, or a function returning/throwing
const errors = [];

const reply = value => (typeof value === 'function' ? value() : value);
let ownedGames; // GetOwnedGames reply for sync, or a function returning/throwing
let summaries; // GetPlayerSummaries reply, or a function returning/throwing
const fakeSteamApi = {
  async getOwnedGames() { return reply(ownedGames); },
  async getPlayerSummaries() { return reply(summaries); },
  async getPlayerAchievements(steamId, appId) {
    calls.push(['progress', steamId, appId]);
    return reply(progress[steamId]);
  },
  async getSchemaForGame(appId) {
    calls.push(['schema', appId]);
    return reply(schema);
  },
};

const noData = () => { throw new SteamApiError('STEAM_NO_DATA', 'This game has no Steam achievements.'); };
const icon = name => `https://cdn/${name}.jpg`;

before(async () => {
  ({ api, alice, bob } = await startSteamApi({
    steamApi: fakeSteamApi, now: () => new Date(clock), logger: { error: (...args) => errors.push(args) },
  }));
});

after(async () => api?.stop());

// Each test uses its own app ID, so the router's in-memory schema cache never
// leaks between tests. `appId` is set per test by fresh().
let appId;
let nextApp = 1000;
function fresh() {
  appId = String(nextApp++);
  return appId;
}

beforeEach(async () => {
  await Promise.all([SteamLibrary.deleteMany({}), SteamAchievements.deleteMany({})]);
  clock = Date.parse('2026-11-01T12:00:00Z');
  calls = [];
  errors.length = 0;
  ownedGames = [];
  summaries = [];
  fresh();
  progress = {
    [ALICE_STEAM]: {
      appId, gameName: 'Hades', total: 3,
      unlocked: [{ apiName: 'AchBeatHades', unlockedAt: new Date('2026-10-02T10:00:00Z') }],
    },
    [BOB_STEAM]: { appId, gameName: 'Hades', total: 3, unlocked: [] },
  };
  schema = {
    appId, gameName: 'Hades',
    achievements: [
      { apiName: 'AchBeatHades', displayName: 'Is There No Escape?', description: 'Clear an escape attempt.', hidden: false, iconUrl: icon('beat'), iconGrayUrl: icon('beat_gray') },
      { apiName: 'AchFishing', displayName: 'Catch of the Day', description: 'Catch a fish.', hidden: true, iconUrl: icon('fish'), iconGrayUrl: icon('fish_gray') },
      { apiName: 'AchBoon', displayName: 'Boon Collector', description: '', hidden: false, iconUrl: icon('boon'), iconGrayUrl: '' },
    ],
  };
  const clearSync = { steamSyncStartedAt: '', steamSyncedAt: '', steamPrivacyIssue: '' };
  await User.updateOne({ _id: alice.id }, { $set: { steamId: ALICE_STEAM }, $unset: clearSync });
  await User.updateOne({ _id: bob.id }, { $set: { steamId: BOB_STEAM }, $unset: clearSync });
  await SteamLibrary.create([
    { user: alice.id, appId, name: 'Hades' },
    { user: bob.id, appId, name: 'Hades' },
  ]);
});

const achievements = (cookie = alice.cookie, id = appId) => api.request(`/steam/achievements/${id}`, { cookie });
const advance = ms => { clock += ms; };
const progressCalls = () => calls.filter(([kind]) => kind === 'progress').length;
const schemaCalls = () => calls.filter(([kind]) => kind === 'schema').length;

test('a cache miss fetches progress and the schema and merges them', async () => {
  const result = await achievements();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    appId,
    unlocked: 1,
    total: 3,
    hasAchievements: true,
    achievements: [
      { apiName: 'AchBeatHades', name: 'Is There No Escape?', description: 'Clear an escape attempt.', iconUrl: icon('beat'), hidden: false, unlocked: true, unlockedAt: '2026-10-02T10:00:00.000Z' },
      { apiName: 'AchFishing', name: 'Hidden achievement', description: '', iconUrl: icon('fish_gray'), hidden: true, unlocked: false, unlockedAt: null },
      { apiName: 'AchBoon', name: 'Boon Collector', description: '', iconUrl: icon('boon'), hidden: false, unlocked: false, unlockedAt: null },
    ],
    fetchedAt: new Date(clock).toISOString(),
    stale: false,
  });
  assert.deepEqual(calls, [['progress', ALICE_STEAM, appId], ['schema', appId]]);
  const stored = await SteamAchievements.findOne({ user: alice.id, appId }).lean();
  assert.equal(stored.total, 3);
  assert.deepEqual(stored.unlocked.map(entry => entry.apiName), ['AchBeatHades']);
});

test('an unlocked hidden achievement shows its name and description', async () => {
  progress[ALICE_STEAM].unlocked.push({ apiName: 'AchFishing', unlockedAt: null });
  const fishing = (await achievements()).body.achievements[1];
  assert.equal(fishing.name, 'Catch of the Day');
  assert.equal(fishing.description, 'Catch a fish.');
  assert.equal(fishing.iconUrl, icon('fish'));
});

test('a cache hit within the TTL does not call Steam', async () => {
  await achievements();
  advance(ACHIEVEMENTS_TTL_MS - 1000);
  progress[ALICE_STEAM].unlocked = [];
  const result = await achievements();
  assert.equal(result.body.unlocked, 1, 'served from the cache');
  assert.equal(progressCalls(), 1);
  assert.equal(schemaCalls(), 1);
});

test('an expired cache is refreshed from Steam', async () => {
  await achievements();
  advance(ACHIEVEMENTS_TTL_MS);
  progress[ALICE_STEAM].unlocked.push({ apiName: 'AchBoon', unlockedAt: new Date('2026-11-01T11:00:00Z') });
  const result = await achievements();
  assert.equal(result.body.unlocked, 2);
  assert.equal(result.body.fetchedAt, new Date(clock).toISOString());
  assert.equal(progressCalls(), 2);
  assert.equal(schemaCalls(), 1, 'the schema has its own, longer TTL');
  assert.equal(await SteamAchievements.countDocuments({ user: alice.id }), 1);
});

test('the schema is shared across users and refreshed after its TTL', async () => {
  await achievements();
  await achievements(bob.cookie);
  assert.equal(schemaCalls(), 1);
  advance(SCHEMA_TTL_MS);
  await achievements(bob.cookie);
  assert.equal(schemaCalls(), 2);
});

test('a game without achievements is a normal answer, not an error', async () => {
  progress[ALICE_STEAM] = noData;
  const result = await achievements();
  assert.equal(result.status, 200);
  assert.deepEqual(
    { ...result.body, fetchedAt: undefined },
    { appId, unlocked: 0, total: 0, hasAchievements: false, achievements: [], fetchedAt: undefined, stale: false },
  );
  assert.equal(schemaCalls(), 0);
  await achievements();
  assert.equal(progressCalls(), 1, 'cached like any other result');
});

test('a missing schema lists unlocked achievements by API name', async () => {
  schema = noData;
  const result = await achievements();
  assert.equal(result.status, 200);
  assert.equal(result.body.total, 3);
  assert.deepEqual(result.body.achievements, [
    { apiName: 'AchBeatHades', name: 'AchBeatHades', description: '', iconUrl: '', hidden: false, unlocked: true, unlockedAt: '2026-10-02T10:00:00.000Z' },
  ]);
});

test('a failed schema request is not cached', async () => {
  schema = () => { throw new SteamApiError('STEAM_UNAVAILABLE', 'Steam timed out.'); };
  assert.equal((await achievements()).body.achievements.length, 1);
  schema = { appId, gameName: 'Hades', achievements: [] };
  await achievements(bob.cookie);
  assert.equal(schemaCalls(), 2);
});

test('an expired schema that fails to refresh is kept and retried after a delay', async () => {
  await achievements();
  advance(SCHEMA_TTL_MS);
  schema = () => { throw new SteamApiError('STEAM_UNAVAILABLE', 'Steam timed out.'); };
  const result = await achievements(bob.cookie);
  assert.equal(result.status, 200);
  assert.equal(result.body.achievements[0].name, 'Is There No Escape?', 'the old schema is still served');
  assert.equal(schemaCalls(), 2);
  await achievements(); // alice's progress has expired too, so this reads the schema again
  assert.equal(schemaCalls(), 2, 'no retry before the delay');
  advance(SCHEMA_RETRY_MS);
  await achievements();
  assert.equal(schemaCalls(), 3);
});

test('outages serve expired cached progress marked stale', async () => {
  await achievements();
  for (const code of ['STEAM_UNAVAILABLE', 'STEAM_RATE_LIMITED', 'STEAM_BAD_KEY']) {
    advance(ACHIEVEMENTS_TTL_MS);
    progress[ALICE_STEAM] = () => { throw new SteamApiError(code, 'Steam failed.'); };
    const result = await achievements();
    assert.equal(result.status, 200, code);
    assert.equal(result.body.stale, true);
    assert.equal(result.body.unlocked, 1);
    assert.equal(result.body.fetchedAt, '2026-11-01T12:00:00.000Z');
  }
  assert.equal(errors.length, 1, 'a bad key is logged');
});

test('outages with no cache answer with the Steam error', async () => {
  progress[ALICE_STEAM] = () => { throw new SteamApiError('STEAM_UNAVAILABLE', 'Steam timed out.'); };
  const result = await achievements();
  assert.equal(result.status, 503);
  assert.equal(result.body.error.code, 'STEAM_UNAVAILABLE');
});

test('a private profile answers 403 even with a cache', async () => {
  await achievements();
  advance(ACHIEVEMENTS_TTL_MS);
  progress[ALICE_STEAM] = () => { throw new SteamApiError('STEAM_PROFILE_PRIVATE', 'This Steam profile is not public.'); };
  const result = await achievements();
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, 'STEAM_PROFILE_PRIVATE');
});

test('validates the app ID and requires the game in the synced library', async () => {
  for (const id of ['abc', '12345678901', '1e3', '-5']) {
    const result = await achievements(alice.cookie, id);
    assert.equal(result.status, 400, id);
    assert.equal(result.body.error.code, 'INVALID_ID');
  }
  const notOwned = await achievements(alice.cookie, '999999');
  assert.equal(notOwned.status, 404);
  assert.equal(notOwned.body.error.code, 'STEAM_GAME_NOT_OWNED');
  assert.deepEqual(calls, []);
});

test('requires sign-in, a linked account and a configured key', async () => {
  assert.equal((await api.request(`/steam/achievements/${appId}`)).status, 401);
  assert.equal((await api.request(`/steam-off/achievements/${appId}`, { cookie: alice.cookie })).status, 503);
  await User.updateOne({ _id: alice.id }, { $unset: { steamId: '' } });
  const result = await achievements();
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'STEAM_NOT_LINKED');
  assert.deepEqual(calls, []);
});

test('disconnecting while fetching leaves no cached achievements behind', async () => {
  progress[ALICE_STEAM] = async () => {
    await api.request('/steam', { method: 'DELETE', cookie: alice.cookie });
    return { appId, gameName: 'Hades', total: 1, unlocked: [] };
  };
  const result = await achievements();
  assert.equal(result.status, 409);
  assert.equal(await SteamAchievements.countDocuments({ user: alice.id }), 0);
});

test('a profile found private by sync hides cached achievements until a sync succeeds', async () => {
  assert.equal((await achievements()).status, 200);

  ownedGames = () => { throw new SteamApiError('STEAM_PROFILE_PRIVATE', 'This Steam profile\'s game details are not public.'); };
  summaries = [{ steamId: ALICE_STEAM, personaName: 'alice', avatarUrl: '', profileUrl: '', visibility: 'private' }];
  const sync = await api.request('/steam/sync', { method: 'POST', cookie: alice.cookie });
  assert.equal(sync.status, 403);

  const hidden = await achievements();
  assert.equal(hidden.status, 403, 'the fresh cache is not served');
  assert.deepEqual(hidden.body.error, sync.body.error);
  assert.equal(hidden.body.error.privacy, 'profile');
  assert.equal(progressCalls(), 1, 'Steam is not called either');
  assert.equal((await achievements(bob.cookie)).status, 200, 'other users are unaffected');

  ownedGames = [{ appId, name: 'Hades', playtimeMinutes: 10, lastPlayedAt: null, iconUrl: '' }];
  assert.equal((await api.request('/steam/sync', { method: 'POST', cookie: alice.cookie })).status, 200);
  const shown = await achievements();
  assert.equal(shown.status, 200);
  assert.equal(shown.body.unlocked, 1);
});

// #143 (from #126): the other private case. The profile is public but its game
// details aren't, so GetOwnedGames fails while GetPlayerSummaries succeeds.
test('private game details found by sync hide cached achievements, and a later sync restores the same cache', async () => {
  const before = await achievements();
  assert.equal(before.status, 200);

  ownedGames = () => { throw new SteamApiError('STEAM_PROFILE_PRIVATE', 'This Steam profile\'s game details are not public.'); };
  summaries = [{ steamId: ALICE_STEAM, personaName: 'alice', avatarUrl: '', profileUrl: '', visibility: 'public' }];
  const sync = await api.request('/steam/sync', { method: 'POST', cookie: alice.cookie });
  assert.equal(sync.status, 403);
  assert.equal(sync.body.error.privacy, 'gameDetails');

  const hidden = await achievements();
  assert.equal(hidden.status, 403, 'the fresh cache is not served');
  assert.deepEqual(hidden.body.error, sync.body.error);

  ownedGames = [{ appId, name: 'Hades', playtimeMinutes: 10, lastPlayedAt: null, iconUrl: '' }];
  assert.equal((await api.request('/steam/sync', { method: 'POST', cookie: alice.cookie })).status, 200);
  const restored = await achievements();
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.body, before.body, 'the original cached body comes back');
  assert.equal(progressCalls(), 1, 'without fetching progress again');
});
