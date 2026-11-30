const { parseArgs } = require('node:util');
const { connectDatabase, disconnectDatabase } = require('sidequest-database');
const Game = require('sidequest-database/models/Game');
const { createIgdbClient } = require('../src/igdb');
const { backfillGameCovers, importGames } = require('../src/igdbImport');

// Usage: npm run import:games -- --limit 500
async function main() {
  const { values } = parseArgs({ options: {
    limit: { type: 'string', default: '500' },
    'covers-only': { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  } });
  if (values['dry-run'] && !values['covers-only']) throw new Error('--dry-run requires --covers-only.');
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit must be a positive integer.');
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('Set TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in .env.');

  const connection = await connectDatabase();
  console.log(`Target database: ${connection.name}.`);
  const client = createIgdbClient({ clientId, clientSecret });
  if (values['covers-only']) {
    const stats = await backfillGameCovers({ client, games: Game, dryRun: values['dry-run'] });
    console.log(values['dry-run'] ? 'Cover backfill preview:' : 'Cover backfill results:', stats);
    return;
  }

  await Game.init();
  const total = await importGames({
    client,
    games: Game,
    limit,
    log: message => console.log(message),
  });
  const stored = await Game.countDocuments({ igdbId: { $gt: 0 } });
  console.log(`Done: ${total} games processed. ${stored} imported games are stored in ${connection.name}.`);
  if (total < limit) console.warn(`IGDB returned fewer eligible games than the requested limit (${limit}).`);
}

main()
  .catch(error => {
    console.error('Game import failed:', error.message);
    process.exitCode = 1;
  })
  .finally(disconnectDatabase);
