// Seeds a database with realistic, repeatable demo data (issue #85, PBI-35).
//
//   MONGODB_DB_NAME=sidequest_demo npm run seed:demo
//   MONGODB_DB_NAME=sidequest_demo npm run seed:demo -- --from sidequest_dev
//
// It refuses to touch any database whose name does not contain "demo", checked both
// before connecting and on the live connection before the first write. Each run clears
// the collections it seeds in that database and inserts everything again, so running it
// twice gives the same data. With --from, the game catalog is copied read-only from
// another database on the same server instead of using the built-in list below.

const { parseArgs } = require('node:util');
const { connectDatabase, disconnectDatabase } = require('sidequest-database');
const Follow = require('sidequest-database/models/Follow');
const Game = require('sidequest-database/models/Game');
const GameDeveloper = require('sidequest-database/models/GameDeveloper');
const Review = require('sidequest-database/models/Review');
const SteamAchievements = require('sidequest-database/models/SteamAchievements');
const SteamLibrary = require('sidequest-database/models/SteamLibrary');
const User = require('sidequest-database/models/User');
const { recalculateGameRating } = require('sidequest-database/ratings');
const { hashPassword } = require('../src/password');

const DEMO_DB_NAME = /demo/i;

// Throwaway credentials for the demo database only; documented in server/README.md.
const DEMO_PASSWORD = 'sidequest-demo-password';

function assertDemoDbName(name) {
  if (typeof name !== 'string' || !DEMO_DB_NAME.test(name)) {
    throw new Error(`Refusing to seed database "${name}": its name must contain "demo" (for example sidequest_demo).`);
  }
  return name;
}

const COVER = 'https://images.igdb.com/igdb/image/upload/t_cover_big';

// The demo data lives in seed-demo-data.json so this file holds only code:
// - games: real games with their IGDB ids, cover ids, genres and platforms as the IGDB
//   import stores them, and real Steam app IDs. `key` is how the other lists refer to them.
// - users: one per privacy combination worth showing, plus an admin (alex) and two
//   Game Developer accounts (role "developer", #117): devon, approved for Celeste, and
//   sam, whose request waits in the admin queue. All are password accounts with DEMO_PASSWORD.
// - reviews: [user, game, rating or null, status or null, review text or ''].
// - removedReview: a spam review on Celeste that its approved developer removed.
// - follows: [follower, followee]. Jordan (followers-only activity) is followed by alex
//   and sam but not casey, so signing in as each shows the difference.
// - developerRequests: devon approved for Celeste; sam left pending for the admin queue.
const {
  games: BUILT_IN_GAMES, users: DEMO_USERS, reviews: REVIEWS, removedReview: REMOVED_REVIEW,
  follows: FOLLOWS, developerRequests: DEVELOPER_REQUESTS,
} = require('./seed-demo-data.json');

// Every collection this script writes. Steam caches are cleared too because they
// belong to the users being replaced.
const SEEDED_MODELS = [Review, Follow, GameDeveloper, SteamLibrary, SteamAchievements, User, Game];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const usernameOf = key => `${key}_demo`;

// How the seed's summary describes each demo login.
function loginRole(user) {
  if (user.admin) return 'admin';
  if (user.role !== 'developer') return 'player';
  const request = DEVELOPER_REQUESTS.find(item => item.user === user.key);
  return request ? `developer (${request.status}: ${request.game})` : 'developer';
}

function builtInGameDocs() {
  return BUILT_IN_GAMES.map(({ key: _key, cover, releaseDate, ...fields }) => ({
    ...fields,
    coverUrl: `${COVER}/${cover}.jpg`,
    releaseDate: new Date(`${releaseDate}T00:00:00Z`),
  }));
}

// Copies the games collection of `from` on the same server. Reads only; ratings are
// reset because they are recalculated from the seeded reviews.
async function copyGames(connection, from) {
  const source = connection.getClient().db(from).collection('games');
  const cursor = source.find({}, { projection: { ratingAvg: 0, ratingCount: 0, ratingVersion: 0 } });
  let batch = [];
  let copied = 0;
  for await (const doc of cursor) {
    batch.push({ ...doc, ratingAvg: 0, ratingCount: 0, ratingVersion: 0 });
    if (batch.length === 1000) {
      await Game.collection.insertMany(batch, { ordered: false });
      copied += batch.length;
      batch = [];
    }
  }
  if (batch.length) await Game.collection.insertMany(batch, { ordered: false });
  copied += batch.length;
  if (!copied) throw new Error(`Database "${from}" has no games to copy.`);
  return copied;
}

// Maps each built-in game key to a seeded game, by Steam app ID and then by title.
async function resolveGameIds() {
  const ids = {};
  for (const { key, title, steamAppIds } of BUILT_IN_GAMES) {
    const game = await Game.findOne({ steamAppIds: { $in: steamAppIds } }, '_id').sort({ ratingCount: -1, _id: 1 }).lean()
      ?? await Game.findOne({ title }, '_id').collation({ locale: 'en', strength: 2 }).lean();
    if (game) ids[key] = game._id;
  }
  return ids;
}

// Seeds the connected database. The caller must have checked the database name.
// `from` copies games from another database on the same server; `now` fixes the
// clock for tests. Returns counts and the demo logins.
async function seedDemo({ connection = Game.db, from, now = new Date(), log = () => {} } = {}) {
  assertDemoDbName(connection.name);
  if (from !== undefined && (typeof from !== 'string' || !from || from === connection.name)) {
    throw new Error('--from must name a different database on the same server.');
  }

  // User sets autoIndex: false; build the indexes the API's startup builds.
  await Promise.all([Follow.init(), Game.init(), GameDeveloper.init(), Review.init(), User.createIndexes()]);
  for (const model of SEEDED_MODELS) await model.deleteMany({});

  if (from) {
    log(`Copying games from ${from} (read-only)...`);
    await copyGames(connection, from);
  } else {
    await Game.insertMany(builtInGameDocs());
  }
  const gameIds = await resolveGameIds();
  const missing = BUILT_IN_GAMES.filter(game => !gameIds[game.key]).map(game => game.title);
  if (missing.length) log(`Not in the copied catalog, so their demo reviews are skipped: ${missing.join(', ')}`);

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const userIds = {};
  const userDocs = DEMO_USERS.map(({ key, ...fields }, index) => {
    const createdAt = new Date(now.getTime() - (90 - index) * DAY);
    const user = new User({
      ...fields, username: usernameOf(key), email: `${key}@demo.sidequest.test`, passwordHash,
      createdAt, updatedAt: createdAt,
    });
    userIds[key] = user._id;
    return user;
  });

  // Spread activity over the last few weeks so feeds and "newest" sorts look natural.
  // Raw inserts keep these timestamps; Mongoose would overwrite them with now.
  const reviewDocs = [];
  REVIEWS.forEach(([user, game, rating, status, text], index) => {
    if (!gameIds[game]) return;
    const createdAt = new Date(now.getTime() - ((index * 29) % 45) * DAY - (index % 12) * HOUR - HOUR);
    reviewDocs.push(new Review({
      user: userIds[user], game: gameIds[game], rating: rating ?? undefined, status: status ?? undefined, text,
      createdAt, updatedAt: createdAt,
    }));
  });
  if (gameIds[REMOVED_REVIEW.game]) {
    const { user, game, removedBy, ...fields } = REMOVED_REVIEW;
    reviewDocs.push(new Review({
      ...fields, user: userIds[user], game: gameIds[game], removedBy: userIds[removedBy],
      removedAt: new Date(now.getTime() - 2 * DAY),
      createdAt: new Date(now.getTime() - 3 * DAY), updatedAt: new Date(now.getTime() - 2 * DAY),
    }));
  }

  const followDocs = FOLLOWS.map(([follower, followee], index) => new Follow({
    follower: userIds[follower], followee: userIds[followee], createdAt: new Date(now.getTime() - (60 - index) * DAY),
  }));

  const developerDocs = DEVELOPER_REQUESTS.filter(request => gameIds[request.game]).map(request => new GameDeveloper({
    user: userIds[request.user], game: gameIds[request.game], status: request.status,
    justification: request.justification,
    requestedAt: new Date(now.getTime() - 10 * DAY),
    decidedAt: request.status === 'pending' ? null : new Date(now.getTime() - 9 * DAY),
    decidedBy: request.decidedBy ? userIds[request.decidedBy] : null,
  }));

  for (const [model, docs] of [[User, userDocs], [Review, reviewDocs], [Follow, followDocs], [GameDeveloper, developerDocs]]) {
    await Promise.all(docs.map(doc => doc.validate()));
    if (docs.length) await model.collection.insertMany(docs.map(doc => doc.toObject({ depopulate: true })));
  }

  const ratedGames = [...new Set(reviewDocs.filter(doc => doc.rating != null).map(doc => String(doc.game)))];
  for (const id of ratedGames) await recalculateGameRating(id);

  return {
    counts: {
      games: await Game.estimatedDocumentCount(),
      gamesWithSteamIds: await Game.countDocuments({ 'steamAppIds.0': { $exists: true } }),
      users: userDocs.length,
      ratings: reviewDocs.filter(doc => doc.rating != null && !doc.removedAt).length,
      writtenReviews: reviewDocs.filter(doc => doc.text && !doc.removedAt).length,
      wishlist: reviewDocs.filter(doc => doc.status === 'wishlist').length,
      backlog: reviewDocs.filter(doc => doc.status === 'backlog').length,
      removedReviews: reviewDocs.filter(doc => doc.removedAt).length,
      follows: followDocs.length,
      approvedDevelopers: developerDocs.filter(doc => doc.status === 'approved').length,
      pendingDeveloperRequests: developerDocs.filter(doc => doc.status === 'pending').length,
    },
    logins: DEMO_USERS.map(user => ({
      username: usernameOf(user.key), password: DEMO_PASSWORD, displayName: user.displayName,
      role: loginRole(user),
      activityVisibility: user.activityVisibility, wishlistVisibility: user.wishlistVisibility,
    })),
  };
}

async function main() {
  const { values } = parseArgs({ options: { from: { type: 'string' } } });
  // connectDatabase falls back to sidequest_dev, which this rejects.
  assertDemoDbName(process.env.MONGODB_DB_NAME || 'sidequest_dev');
  const connection = await connectDatabase();
  // Check the live connection too, before anything is written.
  assertDemoDbName(connection.name);

  const { counts, logins } = await seedDemo({ connection, from: values.from, log: message => console.log(message) });
  console.log(`Seeded ${connection.name}:`);
  for (const [name, count] of Object.entries(counts)) console.log(`  ${name}: ${count}`);
  console.log(`\nDemo logins (password for all: ${DEMO_PASSWORD}):`);
  for (const login of logins) {
    console.log(`  ${login.username.padEnd(12)} ${login.role.padEnd(30)} activity=${login.activityVisibility}, wishlist=${login.wishlistVisibility}`);
  }
}

if (require.main === module) {
  main()
    .catch(error => {
      console.error('Demo seed failed:', error.message);
      process.exitCode = 1;
    })
    .finally(disconnectDatabase);
}

module.exports = {
  assertDemoDbName, seedDemo, BUILT_IN_GAMES, DEMO_USERS, DEMO_PASSWORD, REVIEWS, REMOVED_REVIEW, FOLLOWS,
};
