const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDatabase, disconnectDatabase } = require('sidequest-database');
const Follow = require('sidequest-database/models/Follow');
const Game = require('sidequest-database/models/Game');
const GameDeveloper = require('sidequest-database/models/GameDeveloper');
const Review = require('sidequest-database/models/Review');
const User = require('sidequest-database/models/User');
const { topGames } = require('sidequest-database/games');
const { verifyPassword } = require('../src/password');
const {
  assertDemoDbName, seedDemo, BUILT_IN_GAMES, DEMO_USERS, DEMO_PASSWORD, REVIEWS, FOLLOWS,
} = require('../scripts/seed-demo');

describe('demo seed database name guard', () => {
  test('rejects databases not named for the demo', () => {
    for (const name of ['sidequest_dev', 'sidequest', 'sidequest_test', '', undefined]) {
      assert.throws(() => assertDemoDbName(name), /must contain "demo"/, String(name));
    }
  });

  test('accepts demo databases', () => {
    assert.equal(assertDemoDbName('sidequest_demo'), 'sidequest_demo');
    assert.equal(assertDemoDbName('Demo'), 'Demo');
  });
});

describe('demo seed', () => {
  let mongod;
  let connection;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectDatabase({ uri: mongod.getUri(), dbName: 'sidequest_demo' });
  });
  after(async () => {
    await disconnectDatabase();
    await mongod.stop();
  });

  test('refuses to write to a database not named for the demo', async () => {
    const other = connection.useDb('sidequest_dev');
    await assert.rejects(seedDemo({ connection: other }), /must contain "demo"/);
    assert.equal(await other.db.collection('users').countDocuments(), 0);
    assert.equal(await connection.db.collection('users').countDocuments(), 0);
  });

  test('seeds every demo feature and is idempotent', { timeout: 60000 }, async () => {
    await seedDemo({ connection });
    const { counts, logins } = await seedDemo({ connection });

    assert.equal(await Game.countDocuments(), BUILT_IN_GAMES.length);
    assert.equal(await Game.countDocuments({ 'steamAppIds.0': { $exists: true } }), BUILT_IN_GAMES.length);
    assert.equal(await User.countDocuments(), DEMO_USERS.length);
    assert.equal(await Review.countDocuments(), REVIEWS.length + 1);
    assert.equal(await Follow.countDocuments(), FOLLOWS.length);
    assert.equal(counts.games, BUILT_IN_GAMES.length);
    assert.equal(logins.length, DEMO_USERS.length);

    // One record per user and game.
    const pairs = await Review.aggregate([{ $group: { _id: { user: '$user', game: '$game' }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]);
    assert.deepEqual(pairs, []);

    // Every privacy value is represented for both settings.
    for (const field of ['activityVisibility', 'wishlistVisibility']) {
      assert.deepEqual((await User.distinct(field)).sort(), ['followers', 'private', 'public']);
    }
    assert.equal(await User.countDocuments({ admin: true }), 1);

    // Password login works with the documented password.
    const user = await User.findOne({ username: logins[0].username }).select('+passwordHash');
    assert.equal(await verifyPassword(DEMO_PASSWORD, user.passwordHash), true);

    // The removed review is hidden from the game's rating and removed by its approved developer.
    const removed = await Review.findOne({ removedAt: { $ne: null } }).lean();
    assert.ok(removed.removalReason);
    const approval = await GameDeveloper.findOne({ user: removed.removedBy, game: removed.game, status: 'approved' });
    assert.ok(approval, 'removed by an approved developer of the game');
    // Developer APIs need the persistent developer role too (#117): devon keeps working.
    assert.equal((await User.findById(removed.removedBy).lean()).role, 'developer');
    const devon = await User.findOne({ username: 'devon_demo' }).lean();
    assert.equal(String(devon._id), String(removed.removedBy));
    assert.equal(logins.find(login => login.username === 'devon_demo').role, 'developer (approved: celeste)');
    for (const request of await GameDeveloper.find().lean()) {
      assert.equal((await User.findById(request.user).lean()).role, 'developer', 'every requester is a developer account');
    }
    assert.deepEqual((await User.distinct('role')).sort(), ['developer', 'regular']);
    assert.equal(await User.countDocuments({ role: 'developer' }), 2);
    const celeste = await Game.findById(removed.game).lean();
    const visible = await Review.find({ game: removed.game, removedAt: null, rating: { $ne: null } }).lean();
    assert.equal(celeste.ratingCount, visible.length);
    assert.equal(await GameDeveloper.countDocuments({ status: 'pending' }), 1);

    // Top Rated has meaningful output at the default threshold, and excludes games below it.
    const top = await topGames({ minCount: 3, limit: 50 });
    assert.ok(top.length >= 8, `expected at least 8 ranked games, got ${top.length}`);
    assert.ok(top.every(game => game.ratingCount >= 3));
    assert.ok(await Game.exists({ ratingCount: { $gte: 1, $lt: 3 } }), 'some rated games fall below the threshold');

    assert.ok(await Review.exists({ status: 'wishlist' }));
    assert.ok(await Review.exists({ status: 'backlog' }));
  });

  test('--from copies games read-only and links demo data to them', { timeout: 60000 }, async () => {
    const source = connection.getClient().db('sidequest_source');
    await source.collection('games').insertMany([
      { title: 'Celeste', steamAppIds: ['504230'], genres: ['Platform'], ratingAvg: 4.9, ratingCount: 99 },
      { title: 'Hades', steamAppIds: ['1145360'], genres: ['Indie'], ratingAvg: 4.8, ratingCount: 50 },
      { title: 'Not In The Demo List', genres: ['Puzzle'] },
    ]);
    const before = await source.collection('games').find().toArray();

    const { counts } = await seedDemo({ connection, from: 'sidequest_source' });

    assert.deepEqual(await source.collection('games').find().toArray(), before);
    assert.equal(counts.games, 3);
    assert.ok(await Review.exists({ removedAt: { $ne: null } }));
    const hades = await Game.findOne({ title: 'Hades' }).lean();
    assert.equal(hades.ratingCount, await Review.countDocuments({ game: hades._id, rating: { $ne: null } }));
    assert.equal(await Game.countDocuments({ title: 'Not In The Demo List', ratingCount: 0 }), 1);
    await assert.rejects(seedDemo({ connection, from: 'sidequest_demo' }), /different database/);
  });
});
