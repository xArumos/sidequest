const { Router } = require('express');
const { igdbCoverUrl } = require('./igdbCover');
const Review = require('sidequest-database/models/Review');
const { findGames, topGames, getGameById, getGameFilters, countImportedGames, SORTS } = require('sidequest-database/games');
const { HttpError, textParam, intParam, objectIdParam } = require('./http');

// The public shape of a game in every API response. coverUrl accepts the stored URL
// or the raw IGDB cover fields from older imports, normalized by igdbCoverUrl.
function gameSummary(game) {
  return {
    id: String(game._id),
    title: game.title,
    slug: game.slug ?? '',
    coverUrl: igdbCoverUrl(game.coverUrl) || igdbCoverUrl(game.cover?.image_id) || igdbCoverUrl(game.cover?.url),
    genres: game.genres ?? [],
    platforms: game.platforms ?? [],
    releaseDate: game.releaseDate ?? null,
    ratingAvg: game.ratingAvg ?? 0,
    ratingCount: game.ratingCount ?? 0,
  };
}

// Public, read-only catalog routes (PBI-11 to PBI-16 and the catalog gap).
function createGamesRouter({ rankingMinCount = 3 } = {}) {
  const router = Router();

  // GET /api/games?q=&genre=&platform=&sort=&page=&limit=: search, filter, sort and
  // paginate the catalog (PBI-14, 15). Any filter may be empty; up to 50 per page.
  router.get('/', async (req, res) => {
    const sort = textParam(req.query, 'sort') || 'title';
    if (!SORTS.includes(sort)) throw new HttpError(400, 'INVALID_QUERY', `sort must be one of: ${SORTS.join(', ')}.`);
    const result = await findGames({
      search: textParam(req.query, 'q'),
      genre: textParam(req.query, 'genre'),
      platform: textParam(req.query, 'platform'),
      sort,
      page: intParam(req.query, 'page', { fallback: 1, min: 1, max: 100000 }),
      limit: intParam(req.query, 'limit', { fallback: 20, min: 1, max: 50 }),
    });
    res.json({ ...result, games: result.games.map(gameSummary) });
  });

  // GET /api/games/catalog-summary: how many games were imported from IGDB, for the
  // landing page. Not cached, so a fresh import shows up immediately.
  router.get('/catalog-summary', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ importedTotal: await countImportedGames() });
  });

  // GET /api/games/filters: every genre and platform in the catalog, for the filter menus.
  router.get('/filters', async (_req, res) => {
    res.json(await getGameFilters());
  });

  // GET /api/games/top?limit=: highest-rated games that have at least `rankingMinCount`
  // ratings (PBI-12, 13), so one 5-star rating can't top the chart.
  router.get('/top', async (req, res) => {
    const limit = intParam(req.query, 'limit', { fallback: 10, min: 1, max: 50 });
    const games = await topGames({ minCount: rankingMinCount, limit });
    res.json({ games: games.map(gameSummary), minCount: rankingMinCount });
  });

  // GET /api/games/:id: one game with its summary text and rating aggregates (PBI-09, 11).
  // Declared last so /top, /filters and /catalog-summary aren't read as ids.
  router.get('/:id', async (req, res) => {
    const game = await getGameById(objectIdParam(req.params.id, 'game id'));
    if (!game) throw new HttpError(404, 'GAME_NOT_FOUND', 'Game not found.');
    // ratingCount counts star ratings; reviewCount counts visible records with written text.
    const reviewCount = await Review.countDocuments({ game: game._id, text: { $gt: '' }, removedAt: null });
    res.json({ game: { ...gameSummary(game), summary: game.summary ?? '', reviewCount } });
  });

  return router;
}

module.exports = { createGamesRouter, gameSummary };
