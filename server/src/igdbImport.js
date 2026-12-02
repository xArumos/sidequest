// Game catalog import from IGDB (`npm run import:games`): fetches popular games page by
// page, maps them to our Game model, upserts them, and can backfill missing covers.
const { igdbCoverUrl } = require('./igdbCover');
// IGDB's maximum number of results per query.
const MAX_PAGE_SIZE = 500;
// Steam's id in IGDB's external game sources. IGDB is replacing `category` with
// `external_game_source`, so accept either field.
const STEAM_SOURCE = 1;

// The IGDB fields mapIgdbGame reads; dotted names expand the referenced records.
const FIELDS = [
  'name', 'slug', 'summary', 'first_release_date', 'cover.image_id', 'cover.url', 'genres.name', 'platforms.name',
  'external_games.uid', 'external_games.category', 'external_games.external_game_source',
];

// The IGDB query (Apicalypse syntax) for one page of games, most-rated first.
function popularGamesQuery({ limit, offset }) {
  // Popular, rated main releases only; version_parent excludes editions like "GOTY".
  return `fields ${FIELDS.join(',')}; where total_rating_count > 20 & version_parent = null; `
    + `sort total_rating_count desc; limit ${limit}; offset ${offset};`;
}

// Converts one IGDB game into our Game fields: genre and platform names, a normalized
// cover URL, Steam app IDs (used to match Steam libraries) and the release date
// converted from IGDB's Unix seconds.
function mapIgdbGame(raw) {
  const isSteam = external => external.external_game_source === STEAM_SOURCE || external.category === STEAM_SOURCE;
  const game = {
    igdbId: raw.id,
    title: raw.name,
    slug: raw.slug,
    summary: raw.summary || '',
    coverUrl: igdbCoverUrl(raw.cover?.image_id) || igdbCoverUrl(raw.cover?.url),
    genres: (raw.genres || []).map(genre => genre.name),
    platforms: (raw.platforms || []).map(platform => platform.name),
    steamAppIds: [...new Set((raw.external_games || []).filter(isSteam).map(external => external.uid).filter(Boolean))],
  };
  if (raw.first_release_date) game.releaseDate = new Date(raw.first_release_date * 1000);
  return game;
}

// Upsert up to `limit` of IGDB's most-rated games, keyed by igdbId. Re-running
// refreshes metadata and never touches stored ratings.
async function importGames({ client, games, limit, log = () => {} }) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('limit must be a positive integer.');
  let imported = 0;
  const seen = new Set();
  for (let offset = 0; offset < limit; offset += MAX_PAGE_SIZE) {
    const page = await client.query('games', popularGamesQuery({ limit: Math.min(MAX_PAGE_SIZE, limit - offset), offset }));
    if (!Array.isArray(page)) throw new Error('IGDB returned an invalid games response.');
    const valid = [];
    for (const raw of page) {
      if (!Number.isSafeInteger(raw.id) || raw.id <= 0 || seen.has(raw.id)
        || typeof raw.name !== 'string' || !raw.name.trim()) continue;
      seen.add(raw.id);
      valid.push(raw);
    }
    if (valid.length) {
      await games.bulkWrite(valid.map(raw => {
        const game = mapIgdbGame(raw);
        // Sparse IGDB responses must not erase a previously stored cover.
        if (!game.coverUrl) delete game.coverUrl;
        return { updateOne: { filter: { igdbId: game.igdbId }, update: { $set: game }, upsert: true } };
      }), { ordered: false });
    }
    imported += valid.length;
    log(`Imported ${imported} games.`);
    if (page.length < MAX_PAGE_SIZE) break;
  }
  return imported;
}

// Re-fetches covers from IGDB for stored games and fixes any that are missing or stored
// in an old format. With dryRun, only counts what would change. Returns the counts.
async function backfillGameCovers({ client, games, dryRun = false, batchSize = 100 }) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_PAGE_SIZE) {
    throw new Error('Cover batch size must be between 1 and 500.');
  }
  const stats = { checked: 0, withCover: 0, withoutCover: 0, notReturned: 0, planned: 0, updated: 0 };

  // Looks up covers for one batch of games in a single IGDB request and updates them.
  async function repairBatch(batch) {
    const ids = batch.map(game => game.igdbId);
    const rows = await client.query('games',
      `fields cover.image_id,cover.url; where id = (${ids.join(',')}); limit ${ids.length};`);
    if (!Array.isArray(rows)) throw new Error('IGDB returned an invalid cover response.');
    const covers = new Map(rows.map(raw => [
      raw.id, igdbCoverUrl(raw.cover?.image_id) || igdbCoverUrl(raw.cover?.url),
    ]));
    const operations = [];
    for (const game of batch) {
      stats.checked += 1;
      if (!covers.has(game.igdbId)) {
        stats.notReturned += 1;
        continue;
      }
      const coverUrl = covers.get(game.igdbId);
      if (!coverUrl) {
        stats.withoutCover += 1;
        continue;
      }
      stats.withCover += 1;
      if (game.coverUrl === coverUrl) continue;
      operations.push({ updateOne: {
        filter: { _id: game._id, igdbId: game.igdbId, coverUrl: game.coverUrl ?? null },
        update: { $set: { coverUrl } },
        timestamps: false,
      } });
    }
    stats.planned += operations.length;
    if (!dryRun && operations.length) {
      const result = await games.bulkWrite(operations, { ordered: false });
      stats.updated += result.modifiedCount;
    }
  }

  let batch = [];
  const records = games.find({ igdbId: { $gt: 0 } }).select('igdbId coverUrl').lean().cursor();
  for await (const game of records) {
    if (!Number.isSafeInteger(game.igdbId)) continue;
    batch.push(game);
    if (batch.length === batchSize) {
      await repairBatch(batch);
      batch = [];
    }
  }
  if (batch.length) await repairBatch(batch);
  return stats;
}

module.exports = { backfillGameCovers, importGames, mapIgdbGame, popularGamesQuery };
