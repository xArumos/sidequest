// API entry point (`npm start` / `npm run dev`): reads the config, connects to MongoDB,
// wires up sessions, auth and the feature routers, starts listening, and shuts down
// cleanly on Ctrl+C or SIGTERM.
const { connectDatabase, disconnectDatabase } = require('sidequest-database');
const { createApp } = require('./app');
const { readConfig } = require('./config');
const { createAuthRouter, requireAuth } = require('./auth');
const { createSessionMiddleware, createSessionRevoker, authNotConfigured } = require('./session');
const { createApiRouters } = require('./routes');
const { createSteamApi } = require('./steamApi');
const { createGoogleVerifier } = require('./google');
const { MongoStore } = require('connect-mongo');
const { assertUserIndexes } = require('./user-indexes');
const Follow = require('sidequest-database/models/Follow');
const User = require('sidequest-database/models/User');
const Review = require('sidequest-database/models/Review');
const GameDeveloper = require('sidequest-database/models/GameDeveloper');

// Starts the API. Throws (and exits non-zero) if the config or database isn't usable.
async function main() {
  const config = readConfig();
  const connection = await connectDatabase();
  // These indexes must exist before the API accepts requests: the unique
  // (follower, followee) index keeps follows idempotent, and unique (user, game)
  // and (game, user) hold reviews and developer mappings to one row each.
  await Promise.all([Follow.init(), Review.init(), GameDeveloper.init()]);
  // Auth is optional: without SESSION_SECRET these stay undefined and every route that
  // needs a user answers 503 (authNotConfigured) while public routes keep working.
  let authRouter;
  let sessionMiddleware;
  let revokeUserSessions;
  if (config.auth) {
    await assertUserIndexes(User.collection);
    await User.createIndexes();
    const store = MongoStore.create({ client: connection.getClient(), dbName: connection.name });
    // Finish the session expiry index before serving requests or allowing shutdown.
    await store.collectionP;
    sessionMiddleware = createSessionMiddleware({ ...config.auth, store });
    // connect-mongo's default collection; account deletion signs the user out everywhere.
    revokeUserSessions = createSessionRevoker({
      collection: connection.getClient().db(connection.name).collection('sessions'),
    });
    authRouter = createAuthRouter({
      ...config.auth,
      frontendOrigin: config.frontendOrigin,
      users: User,
      store,
      verifyGoogleToken: config.auth.googleClientId ? createGoogleVerifier(config.auth.googleClientId) : undefined,
    });
  } else {
    console.log('Authentication is disabled. Set SESSION_SECRET to enable password login; GOOGLE_CLIENT_ID additionally enables Google sign-in.');
  }
  if (!config.steam.enabled) console.log('Steam features are disabled. Set STEAM_API_KEY to enable them.');
  // The guard every feature router uses for signed-in routes.
  const requireSignedIn = config.auth ? requireAuth : authNotConfigured;
  const app = createApp({
    frontendOrigin: config.frontendOrigin,
    authRouter,
    sessionMiddleware,
    writeRateLimit: config.writeRateLimit,
    frontendDir: config.frontendDir,
    trustProxy: config.trustProxy,
    routers: createApiRouters({
      requireAuth: requireSignedIn,
      rankingMinCount: config.rankingMinCount,
      revokeUserSessions,
      secureCookies: config.auth?.secureCookies,
      frontendOrigin: config.frontendOrigin,
      steamConfig: config.steam,
      steamApi: config.steam.enabled ? createSteamApi({ apiKey: config.steam.apiKey }) : null,
    }),
    // Backs GET /api/ready: connected (readyState 1) and answering a ping within 1.5 s.
    isDatabaseReady: async () => {
      if (connection.readyState !== 1) return false;
      await connection.db.command({ ping: 1 }, { timeoutMS: 1500 });
      return true;
    },
  });

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(config.port, config.host, () => resolve(listener));
    listener.once('error', reject);
  });
  console.log(`SideQuest API listening on http://${config.host}:${config.port}`);

  // Graceful shutdown: stop accepting connections, let in-flight requests finish, then
  // close MongoDB. Gives up and exits with an error after 10 s. Runs once per process.
  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal}: shutting down.`);
    const deadline = setTimeout(() => {
      console.error('Shutdown exceeded 10 seconds.');
      process.exit(1);
    }, 10000);
    deadline.unref();
    try {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      await disconnectDatabase();
      console.log('Shutdown complete.');
    } catch (error) {
      console.error('Shutdown failed:', error.message);
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
    }
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(async (error) => {
  console.error('Server startup failed:', error.message);
  process.exitCode = 1;
  await disconnectDatabase();
});
