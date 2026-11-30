const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const User = require('sidequest-database/models/User');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const SteamAchievements = require('sidequest-database/models/SteamAchievements');
const { requireAuth } = require('../src/auth');
const { createSteamRouter } = require('../src/steam');
const { startApi } = require('./helpers/api');

const origin = 'http://localhost:5173';
const endpoint = 'https://steamcommunity.com/openid/login';
const steamId = '76561198000000001';
let api;
let alice;
let checks;
let steamReply;
let summaries;
let summaryCalls;
let clock;
const stubSteamApi = {
  async getPlayerSummaries(id) {
    summaryCalls.push(id);
    if (summaries instanceof Error) throw summaries;
    return summaries;
  },
};

before(async () => {
  api = await startApi({
    '/steam': createSteamRouter({
      frontendOrigin: origin,
      requireAuth,
      fetchSteam: async (url, options) => {
        checks.push({ url, ...options });
        return new Response(steamReply);
      },
    }),
    // The same router with a Steam API key, for the persona (#40).
    '/steam-persona': createSteamRouter({
      frontendOrigin: origin,
      requireAuth,
      steamConfig: { enabled: true, apiKey: 'test-key' },
      steamApi: stubSteamApi,
      now: () => clock,
      logger: { error() {} },
    }),
  });
  await User.createIndexes();
});

after(async () => api?.stop());

beforeEach(async () => {
  await api.reset();
  await Promise.all([SteamLibrary.deleteMany({}), SteamAchievements.deleteMany({})]);
  alice = await api.signIn('alice');
  checks = [];
  steamReply = 'ns:http://specs.openid.net/auth/2.0\nis_valid:true\n';
  summaries = [];
  summaryCalls = [];
  // The persona cache outlives each test, so move past its TTL.
  clock = (clock ?? Date.now()) + 60 * 60 * 1000;
});

async function startConnection(cookie) {
  return fetch(api.base + '/steam/connect', {
    method: 'POST', redirect: 'manual', headers: { Origin: origin, Cookie: cookie },
  });
}

async function begin(cookie = alice.cookie) {
  const result = await startConnection(cookie);
  assert.equal(result.status, 303);
  const url = new URL(result.headers.get('location'));
  assert.equal(url.origin + url.pathname, endpoint);
  assert.equal(url.searchParams.get('openid.mode'), 'checkid_setup');
  assert.equal(url.searchParams.get('openid.realm'), origin + '/');
  return new URL(url.searchParams.get('openid.return_to'));
}

function assertion(returnTo) {
  const claimed = 'https://steamcommunity.com/openid/id/' + steamId;
  return {
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.return_to': returnTo.href,
    'openid.op_endpoint': endpoint,
    'openid.claimed_id': claimed,
    'openid.identity': claimed,
    'openid.response_nonce': new Date().toISOString().slice(0, 19) + 'Zsample',
    'openid.signed': 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.assoc_handle': 'steam-test-handle',
    'openid.sig': 'steam-test-signature',
  };
}

async function callback(returnTo, fields, cookie = alice.cookie) {
  const url = new URL(api.base + '/steam/callback');
  url.searchParams.set('state', returnTo.searchParams.get('state'));
  for (const [key, value] of Object.entries(fields)) url.searchParams.append(key, value);
  const result = await fetch(url, { redirect: 'manual', headers: { Cookie: cookie } });
  assert.equal(result.status, 303);
  return result.headers.get('location');
}

async function connection(cookie = alice.cookie) {
  const result = await api.request('/steam', { cookie });
  assert.equal(result.status, 200);
  return result.body;
}

test('links a verified Steam ID once and allows disconnecting', async () => {
  const returnTo = await begin();
  const proof = assertion(returnTo);
  assert.equal(await callback(returnTo, proof), origin + '/profile?steam=linked');
  assert.equal(checks.length, 1);
  assert.equal(checks[0].url, endpoint);
  assert.equal(checks[0].method, 'POST');
  assert.equal(checks[0].body.get('openid.mode'), 'check_authentication');
  assert.deepEqual(await connection(), { steamId, personaName: null, avatarUrl: null, profileUrl: null });
  const alreadyConnected = await startConnection(alice.cookie);
  assert.equal(alreadyConnected.status, 303);
  assert.equal(alreadyConnected.headers.get('location'), origin + '/profile');
  assert.equal((await api.request('/steam', { method: 'DELETE', cookie: alice.cookie })).status, 204);
  assert.deepEqual(await connection(), { steamId: null });
  assert.equal(await callback(returnTo, proof), origin + '/profile?steam=expired');
  assert.equal(checks.length, 1);
});

test('only the originating SideQuest session can use a pending link', async () => {
  const returnTo = await begin();
  const proof = assertion(returnTo);
  const otherSession = await api.signIn('alice');
  assert.equal(await callback(returnTo, proof, otherSession.cookie), origin + '/profile?steam=expired');
  assert.equal(checks.length, 0);
  assert.equal(await callback(returnTo, proof), origin + '/profile?steam=linked');
});

test('does not link when Steam declines verification or a signed field is missing', async () => {
  const returnTo = await begin();
  const proof = assertion(returnTo);
  steamReply = 'ns:http://specs.openid.net/auth/2.0\nis_valid:false\n';
  assert.equal(await callback(returnTo, proof), origin + '/profile?steam=failed');
  assert.equal(await callback(returnTo, { ...proof, 'openid.signed': 'claimed_id' }), origin + '/profile?steam=failed');
  assert.equal(checks.length, 1);
  assert.deepEqual(await connection(), { steamId: null });
});

test('only one SideQuest account can link a Steam ID', async () => {
  const first = await begin();
  assert.equal(await callback(first, assertion(first)), origin + '/profile?steam=linked');
  const bob = await api.signIn('bob');
  const second = await begin(bob.cookie);
  assert.equal(await callback(second, assertion(second), bob.cookie), origin + '/profile?steam=in-use');
  assert.deepEqual(await connection(bob.cookie), { steamId: null });
});

test('new attempts replace old ones and cancelling clears the pending link', async () => {
  const first = await begin();
  const second = await begin();
  assert.equal(await callback(first, assertion(first)), origin + '/profile?steam=expired');
  assert.equal(await callback(second, { 'openid.mode': 'cancel' }), origin + '/profile?steam=cancelled');
  assert.equal(await callback(second, assertion(second)), origin + '/profile?steam=expired');
  assert.equal(checks.length, 0);
});

test('unsigned-in users cannot read or disconnect a Steam link', async () => {
  for (const [method, path] of [['GET', '/steam'], ['DELETE', '/steam']]) {
    assert.equal((await api.request(path, { method })).status, 401);
  }
});

test('starting a link without a session redirects to sign-in and writes nothing (#110)', async () => {
  // A session that was valid when the profile loaded, then ended in another tab.
  const stale = await api.signIn('alice');
  assert.equal((await api.request('/auth/logout', { method: 'POST', cookie: stale.cookie })).status, 204);
  const result = await startConnection(stale.cookie);
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('location'), origin + '/login?next=%2Fprofile');
  const signedOut = await fetch(api.base + '/steam/connect', { method: 'POST', redirect: 'manual', headers: { Origin: origin } });
  assert.equal(signedOut.status, 303);
  assert.equal(signedOut.headers.get('location'), origin + '/login?next=%2Fprofile');
  assert.equal(await User.countDocuments({ steamLinkHash: { $exists: true } }), 0);
});

test('starting a link still enforces the Origin check, signed in or not', async () => {
  for (const cookie of [alice.cookie, undefined]) {
    const result = await fetch(api.base + '/steam/connect', {
      method: 'POST', redirect: 'manual', headers: { Origin: 'https://evil.example', ...(cookie && { Cookie: cookie }) },
    });
    assert.equal(result.status, 403);
    assert.equal((await result.json()).error.code, 'INVALID_ORIGIN');
  }
  assert.equal(await User.countDocuments({ steamLinkHash: { $exists: true } }), 0);
});

test('disconnecting purges only that user\'s cached Steam data and is idempotent', async () => {
  const returnTo = await begin();
  assert.equal(await callback(returnTo, assertion(returnTo)), origin + '/profile?steam=linked');
  const bob = await api.signIn('bob');
  for (const user of [alice.id, bob.id]) {
    await SteamLibrary.create([{ user, appId: '620', name: 'Portal 2' }, { user, appId: '400', name: 'Portal' }]);
    await SteamAchievements.create({ user, appId: '620', total: 51, unlocked: [{ apiName: 'ACH_WAKE_UP' }] });
  }

  assert.equal((await api.request('/steam', { method: 'DELETE', cookie: alice.cookie })).status, 204);
  assert.deepEqual(await connection(), { steamId: null });
  assert.equal(await SteamLibrary.countDocuments({ user: alice.id }), 0);
  assert.equal(await SteamAchievements.countDocuments({ user: alice.id }), 0);
  assert.equal(await SteamLibrary.countDocuments({ user: bob.id }), 2);
  assert.equal(await SteamAchievements.countDocuments({ user: bob.id }), 1);

  // Again with no link, and for a user who never linked: still 204.
  assert.equal((await api.request('/steam', { method: 'DELETE', cookie: alice.cookie })).status, 204);
  assert.equal((await api.request('/steam', { method: 'DELETE', cookie: bob.cookie })).status, 204);
  assert.equal(await SteamLibrary.countDocuments({ user: bob.id }), 0);
});

test('without a Steam API key the link state has a null persona', async () => {
  const returnTo = await begin();
  assert.equal(await callback(returnTo, assertion(returnTo)), origin + '/profile?steam=linked');
  // This router has no steamApi, like a server without STEAM_API_KEY.
  assert.deepEqual(await connection(), { steamId, personaName: null, avatarUrl: null, profileUrl: null });
});

async function persona(cookie = alice.cookie) {
  const result = await api.request('/steam-persona', { cookie });
  assert.equal(result.status, 200);
  return result.body;
}

test('the link state includes the cached Steam persona (#40)', async () => {
  assert.deepEqual(await persona(), { steamId: null });
  assert.equal(summaryCalls.length, 0);

  const returnTo = await begin();
  assert.equal(await callback(returnTo, assertion(returnTo)), origin + '/profile?steam=linked');
  summaries = [{
    steamId, personaName: 'Gordon', avatarUrl: 'https://avatars.example/g.jpg',
    profileUrl: 'https://steamcommunity.com/id/gordon/', visibility: 'public',
  }];
  const expected = {
    steamId, personaName: 'Gordon', avatarUrl: 'https://avatars.example/g.jpg', profileUrl: 'https://steamcommunity.com/id/gordon/',
  };
  assert.deepEqual(await persona(), expected);
  assert.deepEqual(summaryCalls, [steamId]);

  // Cached for 10 minutes per Steam ID.
  summaries = [{ ...summaries[0], personaName: 'Freeman' }];
  clock += 9 * 60 * 1000;
  assert.deepEqual(await persona(), expected);
  assert.equal(summaryCalls.length, 1);
  clock += 2 * 60 * 1000;
  assert.equal((await persona()).personaName, 'Freeman');
  assert.equal(summaryCalls.length, 2);
});

test('a failed or empty persona lookup still answers with the link (#40)', async () => {
  const returnTo = await begin();
  assert.equal(await callback(returnTo, assertion(returnTo)), origin + '/profile?steam=linked');
  const empty = { steamId, personaName: null, avatarUrl: null, profileUrl: null };

  summaries = new Error('Steam is down');
  assert.deepEqual(await persona(), empty);
  // Failures are not cached, so the next request tries again.
  summaries = [];
  assert.deepEqual(await persona(), empty);
  assert.equal(summaryCalls.length, 2);
});
