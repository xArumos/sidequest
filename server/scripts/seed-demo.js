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

// Real games with their IGDB ids, covers, genres, and platforms as the IGDB import
// stores them, and real Steam app IDs. `key` is how the seed data below refers to them.
const BUILT_IN_GAMES = [
  { key: 'portal2', title: 'Portal 2', igdbId: 72, slug: 'portal-2', cover: 'co1rs4', steamAppIds: ['620'], releaseDate: '2011-04-18',
    genres: ['Platform', 'Puzzle', 'Adventure'], platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'PlayStation 3', 'Xbox 360', 'Nintendo Switch'],
    summary: 'Chell and the robot Wheatley solve physics puzzles in the decaying Aperture Science labs under the watch of GLaDOS.' },
  { key: 'portal', title: 'Portal', igdbId: 71, slug: 'portal', cover: 'coay61', steamAppIds: ['400'], releaseDate: '2007-10-10',
    genres: ['Platform', 'Puzzle', 'Adventure'], platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'PlayStation 3', 'Xbox 360', 'Nintendo Switch'],
    summary: 'A test subject works through Aperture Science test chambers with a gun that opens linked portals.' },
  { key: 'hl2', title: 'Half-Life 2', igdbId: 233, slug: 'half-life-2', cover: 'co1nmw', steamAppIds: ['220'], releaseDate: '2004-11-16',
    genres: ['Shooter'], platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Xbox', 'Xbox 360', 'PlayStation 3'],
    summary: 'Gordon Freeman returns to City 17 to fight the Combine occupation of Earth.' },
  { key: 'cs2', title: 'Counter-Strike 2', igdbId: 242408, slug: 'counter-strike-2', cover: 'coaczd', steamAppIds: ['730'], releaseDate: '2023-09-27',
    genres: ['Shooter', 'Tactical'], platforms: ['PC (Microsoft Windows)', 'Linux'],
    summary: 'Valve\'s free-to-play tactical shooter, rebuilt on the Source 2 engine.' },
  { key: 'dota2', title: 'Dota 2', igdbId: 2963, slug: 'dota-2', cover: 'cod313', steamAppIds: ['570'], releaseDate: '2013-07-09',
    genres: ['Strategy', 'MOBA'], platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux'],
    summary: 'Two teams of five heroes battle to destroy the enemy Ancient in this free-to-play MOBA.' },
  { key: 'hades', title: 'Hades', igdbId: 113112, slug: 'hades--1', cover: 'cob9kr', steamAppIds: ['1145360'], releaseDate: '2020-09-17',
    genres: ['Role-playing (RPG)', 'Hack and slash/Beat \'em up', 'Adventure', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Nintendo Switch', 'PlayStation 4', 'PlayStation 5', 'Xbox One', 'Xbox Series X|S', 'iOS'],
    summary: 'Zagreus, son of Hades, fights his way out of the underworld in a rogue-like dungeon crawler.' },
  { key: 'stardew', title: 'Stardew Valley', igdbId: 17000, slug: 'stardew-valley', cover: 'coa93h', steamAppIds: ['413150'], releaseDate: '2016-02-26',
    genres: ['Role-playing (RPG)', 'Simulator', 'Strategy', 'Adventure', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Nintendo Switch', 'PlayStation 4', 'Xbox One', 'iOS', 'Android'],
    summary: 'Inherit your grandfather\'s farm and build a new life in a small country town.' },
  { key: 'hollow', title: 'Hollow Knight', igdbId: 14593, slug: 'hollow-knight', cover: 'cobfzp', steamAppIds: ['367520'], releaseDate: '2017-02-24',
    genres: ['Platform', 'Adventure', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Nintendo Switch', 'PlayStation 4', 'PlayStation 5', 'Xbox One', 'Xbox Series X|S'],
    summary: 'A 2D metroidvania through the ruined insect kingdom of Hallownest.' },
  { key: 'celeste', title: 'Celeste', igdbId: 26226, slug: 'celeste', cover: 'cob9dh', steamAppIds: ['504230'], releaseDate: '2018-01-25',
    genres: ['Platform', 'Adventure', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Nintendo Switch', 'PlayStation 4', 'Xbox One'],
    summary: 'Help Madeline survive her inner demons on her climb to the top of Celeste Mountain.' },
  { key: 'elden', title: 'Elden Ring', igdbId: 119133, slug: 'elden-ring', cover: 'co4jni', steamAppIds: ['1245620'], releaseDate: '2022-02-25',
    genres: ['Role-playing (RPG)', 'Adventure'],
    platforms: ['PC (Microsoft Windows)', 'PlayStation 4', 'PlayStation 5', 'Xbox One', 'Xbox Series X|S'],
    summary: 'An open-world action RPG from FromSoftware set in the Lands Between.' },
  { key: 'terraria', title: 'Terraria', igdbId: 1879, slug: 'terraria', cover: 'coaamg', steamAppIds: ['105600'], releaseDate: '2011-05-16',
    genres: ['Platform', 'Role-playing (RPG)', 'Simulator', 'Strategy', 'Adventure', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Nintendo Switch', 'PlayStation 4', 'Xbox One', 'iOS', 'Android'],
    summary: 'Dig, fight, explore, and build in a procedurally generated 2D sandbox world.' },
  { key: 'witcher3', title: 'The Witcher 3: Wild Hunt', igdbId: 1942, slug: 'the-witcher-3-wild-hunt', cover: 'coaarl', steamAppIds: ['292030'], releaseDate: '2015-05-19',
    genres: ['Role-playing (RPG)', 'Adventure'],
    platforms: ['PC (Microsoft Windows)', 'PlayStation 4', 'PlayStation 5', 'Xbox One', 'Xbox Series X|S', 'Nintendo Switch'],
    summary: 'Geralt of Rivia searches a war-torn open world for his adopted daughter Ciri.' },
  { key: 'bg3', title: 'Baldur\'s Gate III', igdbId: 119171, slug: 'baldurs-gate-iii', cover: 'co670h', steamAppIds: ['1086940'], releaseDate: '2023-08-03',
    genres: ['Role-playing (RPG)', 'Strategy', 'Turn-based strategy (TBS)', 'Adventure'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'PlayStation 5', 'Xbox Series X|S'],
    summary: 'A party-based Dungeons & Dragons RPG about a mind flayer tadpole and the fate of the Forgotten Realms.' },
  { key: 'cyberpunk', title: 'Cyberpunk 2077', igdbId: 1877, slug: 'cyberpunk-2077', cover: 'coaih8', steamAppIds: ['1091500'], releaseDate: '2020-12-10',
    genres: ['Shooter', 'Role-playing (RPG)', 'Adventure'],
    platforms: ['PC (Microsoft Windows)', 'PlayStation 4', 'PlayStation 5', 'Xbox One', 'Xbox Series X|S'],
    summary: 'A mercenary called V chases a one-of-a-kind implant through Night City.' },
  { key: 'slay', title: 'Slay the Spire', igdbId: 40477, slug: 'slay-the-spire', cover: 'co1iyf', steamAppIds: ['646570'], releaseDate: '2019-01-23',
    genres: ['Role-playing (RPG)', 'Strategy', 'Turn-based strategy (TBS)', 'Card & Board Game', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Nintendo Switch', 'PlayStation 4', 'Xbox One', 'iOS', 'Android'],
    summary: 'A roguelike deck-builder: craft a deck and climb a procedurally generated spire.' },
  { key: 'disco', title: 'Disco Elysium', igdbId: 26472, slug: 'disco-elysium', cover: 'co1sfj', steamAppIds: ['632470'], releaseDate: '2019-10-15',
    genres: ['Role-playing (RPG)', 'Adventure', 'Indie'], platforms: ['PC (Microsoft Windows)', 'Mac'],
    summary: 'An amnesiac detective investigates a murder in the city of Revachol.' },
  { key: 'deadcells', title: 'Dead Cells', igdbId: 26855, slug: 'dead-cells', cover: 'co7jfv', steamAppIds: ['588650', '1087210'], releaseDate: '2018-08-06',
    genres: ['Platform', 'Adventure', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'Nintendo Switch', 'PlayStation 4', 'Xbox One', 'iOS', 'Android'],
    summary: 'A roguelike metroidvania where an immortal prisoner fights through a shifting island.' },
  { key: 'outerwilds', title: 'Outer Wilds', igdbId: 11737, slug: 'outer-wilds', cover: 'co65ac', steamAppIds: ['753640'], releaseDate: '2019-05-28',
    genres: ['Puzzle', 'Simulator', 'Adventure', 'Indie'],
    platforms: ['PC (Microsoft Windows)', 'PlayStation 4', 'PlayStation 5', 'Xbox One', 'Xbox Series X|S', 'Nintendo Switch'],
    summary: 'An open-world mystery about a solar system trapped in a 22-minute time loop.' },
  { key: 'cuphead', title: 'Cuphead', igdbId: 9061, slug: 'cuphead', cover: 'co62ao', steamAppIds: ['268910'], releaseDate: '2017-09-29',
    genres: ['Shooter', 'Platform', 'Adventure', 'Indie', 'Arcade'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Nintendo Switch', 'PlayStation 4', 'Xbox One'],
    summary: 'A run-and-gun boss rush drawn in the style of 1930s cartoons.' },
  { key: 'hotline', title: 'Hotline Miami', igdbId: 1384, slug: 'hotline-miami', cover: 'co1vqp', steamAppIds: ['219150'], releaseDate: '2012-10-23',
    genres: ['Shooter', 'Indie', 'Arcade'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Linux', 'PlayStation 3', 'PlayStation 4', 'PlayStation Vita', 'Xbox One', 'Nintendo Switch'],
    summary: 'A neon-soaked top-down action game about a hitman taking anonymous phone calls.' },
  { key: 'ds3', title: 'Dark Souls III', igdbId: 11133, slug: 'dark-souls-iii', cover: 'cob9ed', steamAppIds: ['374320'], releaseDate: '2016-03-24',
    genres: ['Role-playing (RPG)', 'Adventure'], platforms: ['PC (Microsoft Windows)', 'PlayStation 4', 'Xbox One'],
    summary: 'The final chapter of FromSoftware\'s Souls series, set in the dying kingdom of Lothric.' },
  { key: 'sekiro', title: 'Sekiro: Shadows Die Twice', igdbId: 76882, slug: 'sekiro-shadows-die-twice', cover: 'co2a23', steamAppIds: ['814380'], releaseDate: '2019-03-22',
    genres: ['Adventure'], platforms: ['PC (Microsoft Windows)', 'PlayStation 4', 'Xbox One'],
    summary: 'A shinobi sets out to rescue his lord in a reimagined Sengoku-era Japan.' },
  { key: 'rdr2', title: 'Red Dead Redemption 2', igdbId: 25076, slug: 'red-dead-redemption-2', cover: 'co1q1f', steamAppIds: ['1174180'], releaseDate: '2018-10-26',
    genres: ['Shooter', 'Role-playing (RPG)', 'Adventure'], platforms: ['PC (Microsoft Windows)', 'PlayStation 4', 'Xbox One'],
    summary: 'Arthur Morgan and the Van der Linde gang ride across America at the end of the outlaw era.' },
  { key: 'dave', title: 'Dave the Diver', igdbId: 203722, slug: 'dave-the-diver', cover: 'cocdlv', steamAppIds: ['1868140'], releaseDate: '2023-06-28',
    genres: ['Role-playing (RPG)', 'Simulator', 'Adventure'],
    platforms: ['PC (Microsoft Windows)', 'Mac', 'Nintendo Switch', 'PlayStation 4', 'PlayStation 5'],
    summary: 'Dive for fish by day and run a sushi restaurant by night.' },
];

// One user for each privacy combination worth showing, plus an admin and an approved
// developer. All are password accounts with DEMO_PASSWORD.
const DEMO_USERS = [
  { key: 'alex', displayName: 'Alex Rivera', admin: true, activityVisibility: 'public', wishlistVisibility: 'public',
    bio: 'Site admin. Puzzle games, immersive sims, and anything Valve.' },
  { key: 'sam', displayName: 'Sam Okafor', activityVisibility: 'public', wishlistVisibility: 'followers',
    bio: 'Soulslike enjoyer, Stardew modder, chronic backlog grower.' },
  { key: 'jordan', displayName: 'Jordan Lee', activityVisibility: 'followers', wishlistVisibility: 'followers',
    bio: 'Story first. Only my followers see what I am playing.' },
  { key: 'riley', displayName: 'Riley Chen', activityVisibility: 'private', wishlistVisibility: 'private',
    bio: 'I keep my activity to myself, but my reviews are public.' },
  { key: 'casey', displayName: 'Casey Morgan', activityVisibility: 'public', wishlistVisibility: 'private',
    bio: 'Cozy games and the occasional open-world binge.' },
  { key: 'devon', displayName: 'Devon Park', activityVisibility: 'public', wishlistVisibility: 'public',
    bio: 'Indie developer. Approved developer of Celeste on SideQuest (demo account).' },
  { key: 'morgan', displayName: 'Morgan Diaz', activityVisibility: 'followers', wishlistVisibility: 'public',
    bio: 'Competitive shooters and MOBAs. My wishlist is public, the rest is for followers.' },
];

// [user, game, rating or null, status or null, review text or '']
const REVIEWS = [
  ['alex', 'hades', 5, 'played', 'Every run teaches you something. The writing reacts to everything you do, and the combat never gets old.'],
  ['sam', 'hades', 5, 'played', 'Best roguelike I have played. Clearing Styx with the Twin Fists felt incredible.'],
  ['jordan', 'hades', 4, 'playing', 'Loving the story so far. Escape attempts are getting easier now that I have the mirror upgrades.'],
  ['casey', 'hades', 5, 'played', ''],
  ['morgan', 'hades', 4, 'played', 'Great flow, though the late-game heat grind is not for me.'],

  ['alex', 'hollow', 5, 'played', 'Huge, mysterious, and beautifully hand drawn. The Path of Pain broke me, in a good way.'],
  ['riley', 'hollow', 5, 'played', 'Atmosphere and music are unmatched. Get lost on purpose.'],
  ['sam', 'hollow', 4, 'playing', 'Stuck on the Mantis Lords, but loving every minute.'],
  ['devon', 'hollow', 5, 'played', 'A masterclass in metroidvania design from a tiny team.'],

  ['alex', 'celeste', 5, 'played', 'Tight controls and a genuinely moving story about anxiety. Chapter 9 is brutal.'],
  ['sam', 'celeste', 4, 'played', 'Hard but fair. Assist mode is a great accessibility option.'],
  ['casey', 'celeste', 5, 'played', 'The soundtrack alone is worth it.'],
  ['jordan', 'celeste', 4, 'played', ''],

  ['alex', 'outerwilds', 5, 'played', 'Go in blind. Nothing else plays like it.'],
  ['jordan', 'outerwilds', 5, 'played', 'The ending made me sit in silence for ten minutes.'],
  ['riley', 'outerwilds', 5, 'played', 'Pure curiosity-driven exploration. Knowledge is the only upgrade.'],

  ['jordan', 'disco', 5, 'played', 'The best writing in any game. Your skills argue with you, and they are hilarious.'],
  ['riley', 'disco', 4, 'played', 'Dense and melancholy. Some checks are punishing, but failing is half the fun.'],
  ['casey', 'disco', 5, 'played', ''],

  ['alex', 'bg3', 5, 'played', 'Every problem has five solutions and the game remembers which one you picked.'],
  ['sam', 'bg3', 4, 'playing', 'Act 3 performance is rough on my laptop, but the story is fantastic.'],
  ['morgan', 'bg3', 5, 'played', 'Played it co-op with friends. Chaos every session.'],
  ['casey', 'bg3', 4, 'played', ''],

  ['sam', 'elden', 5, 'played', 'Riding into Limgrave for the first time is one of my favorite gaming moments.'],
  ['riley', 'elden', 4, 'played', 'Gorgeous open world, a few too many recycled bosses.'],
  ['morgan', 'elden', 5, 'played', ''],
  ['devon', 'elden', 3, 'playing', 'Impressive, but I keep bouncing off Margit.'],

  ['alex', 'witcher3', 4, 'played', 'The side quests are better than most games\' main stories.'],
  ['jordan', 'witcher3', 5, 'played', 'The Bloody Baron questline is unforgettable.'],
  ['casey', 'witcher3', 4, 'played', ''],

  ['casey', 'stardew', 5, 'played', 'My comfort game. Three years in and still finding new things.'],
  ['sam', 'stardew', 4, 'played', 'Even better with mods and multiplayer.'],
  ['riley', 'stardew', 5, 'played', ''],
  ['morgan', 'stardew', 4, 'played', 'Surprisingly relaxing break from ranked matches.'],

  ['alex', 'portal2', 5, 'played', 'Funniest game ever made, and the co-op campaign is a must.'],
  ['devon', 'portal2', 5, 'played', 'Perfect puzzle pacing. Every chamber teaches one idea.'],
  ['sam', 'portal2', 5, 'played', ''],
  ['riley', 'portal2', 4, 'played', 'Wheatley carries the second half.'],
  ['jordan', 'portal2', 5, 'played', ''],

  ['morgan', 'cyberpunk', 3, 'played', 'Much better after the 2.0 update, but it still feels unfinished in places.'],
  ['casey', 'cyberpunk', 4, 'played', 'Night City looks amazing and Phantom Liberty is excellent.'],
  ['sam', 'cyberpunk', 2, 'played', 'Played at launch on console. Could not get past the bugs.'],

  ['devon', 'terraria', 4, 'played', 'Endless content for a tiny price.'],
  ['casey', 'terraria', 4, 'played', ''],
  ['sam', 'terraria', 3, 'played', 'Fun with friends, a bit aimless solo.'],

  // Fewer ratings than the Top Rated threshold (3 by default), so these stay off the list.
  ['devon', 'cs2', 3, 'playing', 'Solid, but I miss some CS:GO maps.'],
  ['morgan', 'cs2', 2, 'playing', 'Subtick still feels off to me.'],
  ['morgan', 'dota2', 2, 'played', 'Two thousand hours in and I still do not enjoy it. Send help.'],
  ['riley', 'slay', 5, 'played', 'The deck-builder every other deck-builder copies.'],
  ['devon', 'slay', 4, 'played', ''],
  ['alex', 'hl2', 5, 'played', 'Still holds up twenty years later. Ravenholm!'],
  ['morgan', 'ds3', 5, 'played', 'Best boss lineup in the series.'],
  ['jordan', 'rdr2', 5, 'played', 'Arthur Morgan is one of the best characters in games.'],
  ['casey', 'rdr2', 4, 'played', 'Slow, but the world is breathtaking.'],
  ['riley', 'sekiro', 4, 'playing', 'Parrying finally clicked after the Guardian Ape.'],

  // Status only: what people are playing, want, or own but have not started.
  ['alex', 'cyberpunk', null, 'playing', ''],
  ['alex', 'rdr2', null, 'wishlist', ''],
  ['alex', 'slay', null, 'backlog', ''],
  ['sam', 'disco', null, 'wishlist', ''],
  ['sam', 'dave', null, 'wishlist', ''],
  ['sam', 'sekiro', null, 'backlog', ''],
  ['jordan', 'cuphead', null, 'wishlist', ''],
  ['jordan', 'dave', null, 'wishlist', ''],
  ['jordan', 'bg3', null, 'backlog', ''],
  ['riley', 'hades', null, 'wishlist', ''],
  ['riley', 'rdr2', null, 'wishlist', ''],
  ['riley', 'witcher3', null, 'backlog', ''],
  ['casey', 'outerwilds', null, 'wishlist', ''],
  ['casey', 'hotline', null, 'wishlist', ''],
  ['casey', 'elden', null, 'backlog', ''],
  ['devon', 'bg3', null, 'wishlist', ''],
  ['devon', 'deadcells', null, 'backlog', ''],
  ['morgan', 'portal', null, 'wishlist', ''],
  ['morgan', 'cuphead', null, 'wishlist', ''],
  ['morgan', 'hollow', null, 'backlog', ''],
];

// A spam review on Celeste that its approved developer (devon) removed.
const REMOVED_REVIEW = {
  user: 'morgan', game: 'celeste', rating: 1, status: 'played',
  text: 'FREE STEAM KEYS!!! Visit totally-legit-keys dot biz for every game half off!!!',
  removedBy: 'devon', removalReason: 'Spam: advertises an unrelated website.',
};

// [follower, followee]. Jordan (followers-only activity) is followed by alex and sam but
// not by casey, so signing in as each shows the difference.
const FOLLOWS = [
  ['alex', 'sam'], ['alex', 'jordan'], ['alex', 'devon'],
  ['sam', 'alex'], ['sam', 'jordan'], ['sam', 'riley'],
  ['jordan', 'sam'], ['jordan', 'morgan'],
  ['riley', 'sam'],
  ['casey', 'alex'], ['casey', 'sam'],
  ['devon', 'alex'],
  ['morgan', 'jordan'], ['morgan', 'casey'],
];

const DEVELOPER_REQUESTS = [
  { user: 'devon', game: 'celeste', status: 'approved', decidedBy: 'alex',
    justification: 'Demo account: community lead on the Celeste team.' },
  // Left pending so the admin queue has something to show.
  { user: 'sam', game: 'stardew', status: 'pending', decidedBy: null,
    justification: 'I maintain popular Stardew Valley mods and help run the fan wiki.' },
];

// Every collection this script writes. Steam caches are cleared too because they
// belong to the users being replaced.
const SEEDED_MODELS = [Review, Follow, GameDeveloper, SteamLibrary, SteamAchievements, User, Game];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const usernameOf = key => `${key}_demo`;

function builtInGameDocs() {
  return BUILT_IN_GAMES.map(({ key, cover, releaseDate, ...fields }) => ({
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
      role: user.admin ? 'admin' : user.key === 'devon' ? 'approved developer (Celeste)' : 'player',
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
