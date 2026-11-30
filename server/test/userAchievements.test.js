const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const Follow = require('sidequest-database/models/Follow');
const User = require('sidequest-database/models/User');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const SteamAchievements = require('sidequest-database/models/SteamAchievements');
const { ACHIEVEMENTS_TTL_MS } = require('../src/steamLibrary');
const { SteamApiError } = require('../src/steamApi');
const { startSteamApi, ALICE_STEAM } = require('./helpers/steam');

const newId = () => new User.base.Types.ObjectId();

// GET /api/users/:id/games/:gameId/achievements (#51, PBI-26): achievement
// progress keyed by SideQuest game, behind the owner's activity visibility.

let api;
let alice; // owns the game and is viewed in every test
let bob; // a signed-in stranger
let carol; // follows alice
let clock;
let calls;
let progress; // GetPlayerAchievements reply, or a function returning/throwing
const errors = [];

const reply = value => (typeof value === 'function' ? value() : value);
const fakeSteamApi = {
  async getOwnedGames() { return []; },
  async getPlayerSummaries() { return []; },
  async getPlayerAchievements(steamId, appId) {
    calls.push(['progress', steamId, appId]);
    return reply(progress);
  },
  async getSchemaForGame(appId) {
    calls.push(['schema', appId]);
    return {
      appId, gameName: 'Hades',
      achievements: [
        { apiName: 'AchBeatHades', displayName: 'Is There No Escape?', description: 'Clear an escape attempt.', hidden: false, iconUrl: 'https://cdn/beat.jpg', iconGrayUrl: 'https://cdn/beat_gray.jpg' },
        { apiName: 'AchBoon', displayName: 'Boon Collector', description: '', hidden: false, iconUrl: 'https://cdn/boon.jpg', iconGrayUrl: '' },
      ],
    };
  },
};

before(async () => {
  ({ api, alice, bob } = await startSteamApi({
    steamApi: fakeSteamApi, now: () => new Date(clock), logger: { error: (...args) => errors.push(args) },
  }));
  carol = await api.signIn('carol');
});

after(async () => api?.stop());

// A fresh app ID per test keeps the in-memory schema cache from leaking between tests.
let appId;
let nextApp = 5000;
let gameId;

beforeEach(async () => {
  await Promise.all([SteamLibrary.deleteMany({}), SteamAchievements.deleteMany({}), Follow.deleteMany({})]);
  clock = Date.parse('2026-11-01T12:00:00Z');
  calls = [];
  errors.length = 0;
  appId = String(nextApp++);
  gameId = newId();
  progress = {
    appId, gameName: 'Hades', total: 2,
    unlocked: [{ apiName: 'AchBeatHades', unlockedAt: new Date('2026-10-02T10:00:00Z') }],
  };
  await User.updateOne(
    { _id: alice.id },
    { $set: { steamId: ALICE_STEAM, activityVisibility: 'public' }, $unset: { steamPrivacyIssue: '' } },
  );
  await SteamLibrary.create({ user: alice.id, appId, name: 'Hades', gameId, matchMethod: 'appId', playtimeMinutes: 60 });
  await Follow.create({ follower: carol.id, followee: alice.id });
});

const view = ({ cookie, user = alice.id, game = gameId, prefix = '' } = {}) => (
  api.request(`${prefix}/users/${user}/games/${game}/achievements`, { cookie })
);
const progressCalls = () => calls.filter(([kind]) => kind === 'progress').length;
const setVisibility = value => User.updateOne({ _id: alice.id }, { $set: { activityVisibility: value } });

test('the owner sees their progress in the same shape as /api/steam/achievements/:appId', async () => {
  const result = await view({ cookie: alice.cookie });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    achievements: {
      appId,
      unlocked: 1,
      total: 2,
      hasAchievements: true,
      achievements: [
        { apiName: 'AchBeatHades', name: 'Is There No Escape?', description: 'Clear an escape attempt.', iconUrl: 'https://cdn/beat.jpg', hidden: false, unlocked: true, unlockedAt: '2026-10-02T10:00:00.000Z' },
        { apiName: 'AchBoon', name: 'Boon Collector', description: '', iconUrl: 'https://cdn/boon.jpg', hidden: false, unlocked: false, unlockedAt: null },
      ],
      fetchedAt: new Date(clock).toISOString(),
      stale: false,
    },
  });
  const direct = await api.request(`/steam/achievements/${appId}`, { cookie: alice.cookie });
  assert.deepEqual(direct.body, result.body.achievements);
  assert.equal(progressCalls(), 1, 'both routes share one cache');
});

test('a public profile shows progress to strangers and signed-out viewers', async () => {
  for (const cookie of [bob.cookie, carol.cookie, undefined]) {
    const result = await view({ cookie });
    assert.equal(result.status, 200);
    assert.equal(result.body.achievements.unlocked, 1);
  }
  assert.equal(progressCalls(), 1, 'served from the cache after the first view');
});

test('followers-only activity shows progress to followers and the owner only', async () => {
  await setVisibility('followers');
  assert.equal((await view({ cookie: alice.cookie })).status, 200);
  assert.equal((await view({ cookie: carol.cookie })).body.achievements.unlocked, 1);
  for (const cookie of [bob.cookie, undefined]) {
    const result = await view({ cookie });
    assert.equal(result.status, 403);
    assert.equal(result.body.error.code, 'ACTIVITY_PRIVATE');
  }
});

test('private activity shows progress to the owner only, without calling Steam for others', async () => {
  await setVisibility('private');
  for (const cookie of [bob.cookie, carol.cookie, undefined]) {
    const result = await view({ cookie });
    assert.equal(result.status, 403);
    assert.equal(result.body.error.code, 'ACTIVITY_PRIVATE');
  }
  assert.equal(progressCalls(), 0);
  assert.equal((await view({ cookie: alice.cookie })).status, 200);
});

test('a user without a linked Steam account has no progress', async () => {
  await User.updateOne({ _id: alice.id }, { $unset: { steamId: '' } });
  assert.deepEqual((await view({ cookie: bob.cookie })).body, { achievements: null });
  assert.deepEqual(calls, []);
});

test('a game not matched to the synced library, or not owned, has no progress', async () => {
  await SteamLibrary.updateOne({ user: alice.id, appId }, { $set: { gameId: null, matchMethod: null } });
  assert.deepEqual((await view()).body, { achievements: null });
  assert.deepEqual((await view({ game: newId() })).body, { achievements: null });
  // Another user owning the game doesn't count.
  await SteamLibrary.create({ user: bob.id, appId, gameId });
  assert.deepEqual((await view()).body, { achievements: null });
  assert.deepEqual(calls, []);
});

test('when several Steam apps match the game, the most played one is shown', async () => {
  const other = String(nextApp++);
  await SteamLibrary.create({ user: alice.id, appId: other, name: 'Hades (Demo)', gameId, matchMethod: 'title', playtimeMinutes: 600 });
  const result = await view();
  assert.equal(result.body.achievements.appId, other);
  assert.deepEqual(calls[0], ['progress', ALICE_STEAM, other]);
});

test('without a Steam API key the route answers null, not 503', async () => {
  const result = await view({ prefix: '/off', cookie: alice.cookie });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { achievements: null });
  await setVisibility('private');
  assert.equal((await view({ prefix: '/off', cookie: bob.cookie })).status, 403, 'privacy still applies');
});

test('a Steam failure serves expired cached progress marked stale', async () => {
  await view();
  clock += ACHIEVEMENTS_TTL_MS;
  progress = () => { throw new SteamApiError('STEAM_UNAVAILABLE', 'Steam timed out.'); };
  const result = await view({ cookie: bob.cookie });
  assert.equal(result.status, 200);
  assert.equal(result.body.achievements.stale, true);
  assert.equal(result.body.achievements.unlocked, 1);
  assert.equal(result.body.achievements.fetchedAt, '2026-11-01T12:00:00.000Z');
});

test('a Steam failure with no cache answers null and unavailable, not an error', async () => {
  for (const code of ['STEAM_UNAVAILABLE', 'STEAM_RATE_LIMITED', 'STEAM_BAD_KEY']) {
    progress = () => { throw new SteamApiError(code, 'Steam failed.'); };
    const result = await view({ cookie: bob.cookie });
    assert.equal(result.status, 200, code);
    assert.deepEqual(result.body, { achievements: null, unavailable: true });
  }
  assert.equal(errors.length, 1, 'a bad key is logged');
  assert.equal(await SteamAchievements.countDocuments({}), 0);
});

test('a private Steam profile shows nothing', async () => {
  progress = () => { throw new SteamApiError('STEAM_PROFILE_PRIVATE', 'This Steam profile is not public.'); };
  assert.deepEqual((await view()).body, { achievements: null });

  // Once a sync has found the profile private, even cached progress stays hidden.
  progress = { appId, gameName: 'Hades', total: 2, unlocked: [] };
  assert.equal((await view()).body.achievements.total, 2);
  calls = [];
  await User.updateOne({ _id: alice.id }, { $set: { steamPrivacyIssue: 'profile' } });
  assert.deepEqual((await view({ cookie: alice.cookie })).body, { achievements: null });
  assert.deepEqual(calls, []);
});

test('validates both ids and 404s an unknown user', async () => {
  for (const [user, game] of [['nope', gameId], [alice.id, 'nope'], ['nope', 'nope']]) {
    const result = await view({ user, game });
    assert.equal(result.status, 400, `${user}/${game}`);
    assert.equal(result.body.error.code, 'INVALID_ID');
  }
  const missing = await view({ user: String(newId()) });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'USER_NOT_FOUND');
  assert.deepEqual(calls, []);
});
