const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { Router } = require('express');
const Game = require('sidequest-database/models/Game');
const GameDeveloper = require('sidequest-database/models/GameDeveloper');
const Review = require('sidequest-database/models/Review');
const User = require('sidequest-database/models/User');
const { requireAuth } = require('../src/auth');
const { createDevelopersRouter, requireDeveloper } = require('../src/developers');
const { createLogsRouter } = require('../src/logs');
const { startApi } = require('./helpers/api');

const probe = Router().get('/probe/:gameId', requireDeveloper('gameId'), (_req, res) => res.json({ ok: true }));

// The persistent account role guards every developer API (#117), in addition to the
// game-specific approval tested in developers.test.js.
describe('persistent developer role (#117)', () => {
  let api;
  let game;
  let alice;
  let bob;
  let dev;

  before(async () => {
    api = await startApi({ '': [createLogsRouter({ requireAuth }), createDevelopersRouter({ requireAuth }), probe] });
    // Sign-in is rate limited, so sign in once and reset activity between tests.
    [alice, bob, dev] = [await api.signIn('alice'), await api.signIn('bob'), await api.signIn('dev')];
  });
  after(() => api.stop());

  beforeEach(async () => {
    await api.resetActivity();
    await User.updateMany({}, { $set: { role: 'regular' } });
    await api.setRole(dev, 'developer');
    game = await Game.create({ title: 'Celeste' });
  });

  const approve = who => GameDeveloper.create({ user: who.id, game: game._id, status: 'approved' });
  const spam = async () => (await api.request(`/games/${game._id}/log`, {
    method: 'POST', cookie: bob.cookie, body: { rating: 1, text: 'Spam.' },
  })).body.log.id;
  const remove = (who, reviewId) => api.request(`/dev/reviews/${reviewId}`, {
    method: 'DELETE', cookie: who.cookie, body: { reason: 'Spam link.' },
  });
  const developerRoutes = reviewId => [
    ['POST', `/games/${game._id}/developer-requests`, { justification: 'I wrote the music.' }],
    ['GET', `/games/${game._id}/developer-requests/me`],
    ['GET', '/dev/games'],
    ['GET', '/dev/reviews'],
    ['GET', `/dev/games/${game._id}/reviews`],
    ['DELETE', `/dev/reviews/${reviewId}`, { reason: 'Spam link.' }],
    ['GET', `/probe/${game._id}`],
  ];
  const call = (who, [method, url, body]) => api.request(url, { method, cookie: who?.cookie, body });

  test('regular accounts are denied every developer API, even with an approved game', async () => {
    await approve(alice);
    const reviewId = await spam();
    for (const route of developerRoutes(reviewId)) {
      const response = await call(alice, route);
      assert.equal(response.status, 403, route.join(' '));
      assert.equal(response.body.error.code, 'DEVELOPER_ROLE_REQUIRED', route.join(' '));
      assert.equal((await call(null, route)).status, 401, `${route.join(' ')} signed out`);
    }
    assert.equal(await GameDeveloper.countDocuments({ user: alice.id }), 1, 'no claim was created');
    assert.equal((await Review.findById(reviewId).lean()).removedAt, null, 'nothing was removed');
  });

  test('a developer account may claim a game but needs approval for its reviews', async () => {
    const claim = await call(dev, developerRoutes()[0]);
    assert.equal(claim.status, 201);
    assert.deepEqual((await api.request('/dev/games', { cookie: dev.cookie })).body, { games: [] });
    assert.equal((await call(dev, developerRoutes()[4])).body.error.code, 'NOT_DEVELOPER');
  });

  test('an approved developer account keeps game access, and a role change applies at once', async () => {
    await approve(dev);
    const reviewId = await spam();
    assert.deepEqual((await api.request('/dev/games', { cookie: dev.cookie })).body.games.map(item => item.title), ['Celeste']);
    assert.equal((await api.request(`/dev/games/${game._id}/reviews`, { cookie: dev.cookie })).body.total, 1);
    await api.setRole(dev, 'regular');
    assert.equal((await remove(dev, reviewId)).body.error.code, 'DEVELOPER_ROLE_REQUIRED');
    await api.setRole(dev, 'developer');
    assert.equal((await remove(dev, reviewId)).status, 200);
    assert.equal(String((await Review.findById(reviewId).lean()).removedBy), dev.id);
  });

  test('set-role.js lists approved developers without promoting them, then sets a role explicitly', async () => {
    await approve(alice);
    await GameDeveloper.create({ user: bob.id, game: game._id, status: 'pending' });
    const run = (...args) => new Promise(resolve => {
      execFile(process.execPath, [path.join(__dirname, '../scripts/set-role.js'), ...args], {
        env: { ...process.env, MONGODB_URI: api.mongoUri, MONGODB_DB_NAME: api.dbName },
      }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
    });
    const listed = await run('--list');
    assert.equal(listed.code, 0);
    assert.match(listed.stdout, new RegExp(`${alice.id}\\s+regular\\s+alice <alice@example\\.com>\\s+Celeste`));
    assert.doesNotMatch(listed.stdout, /bob/, 'pending requests are not listed');
    assert.equal((await User.findById(alice.id).lean()).role, 'regular', 'listing changes nothing');

    assert.equal((await run('--user', alice.id, '--role', 'developer')).code, 0);
    assert.equal((await User.findById(alice.id).lean()).role, 'developer');
    assert.equal((await api.request('/dev/games', { cookie: alice.cookie })).status, 200);
    assert.equal((await run('--user', 'alice@example.com', '--role', 'regular')).code, 0);
    assert.equal((await User.findById(alice.id).lean()).role, 'regular');
    for (const args of [['--user', alice.id, '--role', 'admin'], ['--user', alice.id], ['--role', 'developer'],
      ['--user', 'nobody@example.com', '--role', 'developer'], ['--list', '--role', 'developer'], []]) {
      assert.equal((await run(...args)).code, 1, args.join(' '));
    }
    assert.equal((await User.findById(alice.id).lean()).role, 'regular');
  });
});
