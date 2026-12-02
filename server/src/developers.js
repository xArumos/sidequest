// Game developer features (PBI-32, 33): a developer account asks to be recognized as a
// game's developer, an admin approves it (see admin.js), and then the developer can
// read, filter and remove reviews of that game. Access needs both the account-level
// `developer` role and an approved request for the specific game.
const { Router } = require('express');
const Game = require('sidequest-database/models/Game');
const GameDeveloper = require('sidequest-database/models/GameDeveloper');
const Review = require('sidequest-database/models/Review');
const User = require('sidequest-database/models/User');
const { recalculateGameRating } = require('sidequest-database/ratings');
const { findDeveloperReviews, REVIEW_SORTS } = require('sidequest-database/reviews');
const { gameSummary } = require('./games');
const { publicReview } = require('./logs');
const { HttpError, textParam, intParam, objectIdParam, DUPLICATE_KEY } = require('./http');

// Longest request justification or removal reason, in characters.
const MAX_TEXT = 500;
// 403 for anyone who isn't an approved developer of the game involved.
const notDeveloper = () => new HttpError(403, 'NOT_DEVELOPER', 'Only approved developers of this game can do that.');

// Allows only signed-in accounts whose persistent role is `developer` (#117). The role
// is read from the database on every request, like the admin flag, so changing it with
// scripts/set-role.js takes effect immediately. It is checked before, and in addition
// to, the game-specific approval: an approved GameDeveloper request on a regular
// account grants nothing.
async function requireDeveloperRole(req, _res, next) {
  if (!req.session?.userId) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in.');
  const user = await User.findById(req.session.userId, 'role').lean();
  if (user?.role !== 'developer') {
    throw new HttpError(403, 'DEVELOPER_ROLE_REQUIRED', 'Only Game Developer accounts can do that.');
  }
  return next();
}

// True when the user has an approved developer request for this game.
async function isApprovedDeveloper(userId, gameId) {
  return Boolean(await GameDeveloper.exists({ user: userId, game: gameId, status: 'approved' }));
}

// IDs of every game the user is an approved developer of.
async function approvedGameIds(userId) {
  return GameDeveloper.find({ user: userId, status: 'approved' }).distinct('game');
}

// Allows the request only for a signed-in developer account that is an approved
// developer of the game named by req.params[gameIdParam]. Mount it after requireAuth;
// it also answers 401 on its own.
function requireDeveloper(gameIdParam = 'id') {
  const approvedForGame = async (req, _res, next) => {
    const gameId = objectIdParam(req.params[gameIdParam], 'game id');
    if (!await isApprovedDeveloper(req.session.userId, gameId)) throw notDeveloper();
    return next();
  };
  return [requireDeveloperRole, approvedForGame];
}

// What the requester sees of their own request.
function ownRequest(request) {
  return {
    id: String(request._id),
    game: String(request.game._id ?? request.game),
    status: request.status,
    justification: request.justification ?? '',
    requestedAt: request.requestedAt,
    decidedAt: request.decidedAt ?? null,
  };
}

// Approve or reject a request. Used by the admin routes and approve-developer.js.
// A decision can be changed later, e.g. to revoke access. Returns null if not found.
async function decideDeveloperRequest(requestId, status, decidedBy = null) {
  if (!['approved', 'rejected'].includes(status)) throw new RangeError('Status must be approved or rejected.');
  return GameDeveloper.findByIdAndUpdate(requestId, { status, decidedAt: new Date(), decidedBy }, {
    returnDocument: 'after', runValidators: true,
  }).lean();
}

// Strict date input: YYYY-MM-DD, or an ISO 8601 date and time with a time zone.
const DATE_INPUT = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Reads the ?from= or ?to= date filter as a Date, or undefined when it's absent.
// With endOfDay, returns the first instant after the range so the query can use $lt.
function dateParam(query, name, { endOfDay = false } = {}) {
  const value = query[name];
  if (value === undefined) return undefined;
  const message = `${name} must be a date like 2026-01-31 or an ISO 8601 date and time.`;
  if (typeof value !== 'string' || !DATE_INPUT.test(value)) throw new HttpError(400, 'INVALID_QUERY', message);
  const day = value.slice(0, 10);
  // new Date() rolls 2026-02-30 over to March; reject days that don't exist.
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) {
    throw new HttpError(400, 'INVALID_QUERY', message);
  }
  // `to` is inclusive for the caller but exclusive for the query: a bare date covers
  // that whole UTC day, and a date and time covers that exact millisecond.
  if (!endOfDay) return date;
  return new Date(date.getTime() + (value.length === 10 ? ONE_DAY_MS : 1));
}

// Every query parameter the developer review routes accept.
const REVIEW_QUERY = ['gameId', 'minRating', 'maxRating', 'from', 'to', 'hasText', 'sort', 'page', 'limit'];

// Parse and validate the developer review filters (PBI-33). Every problem is reported
// at once in `error.fields`, keyed by query parameter.
function parseReviewQuery(query, { allowGameId }) {
  const fields = {};
  const allowed = allowGameId ? REVIEW_QUERY : REVIEW_QUERY.filter(name => name !== 'gameId');
  // Runs one parameter's parser and records its error instead of stopping at it.
  const read = (name, parse) => {
    try {
      return parse();
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      fields[name] = error.message;
      return undefined;
    }
  };
  for (const name of Object.keys(query)) {
    if (!allowed.includes(name)) fields[name] = `Unknown query parameter. Use: ${allowed.join(', ')}.`;
  }
  const rating = name => read(name, () => intParam(query, name, { min: 1, max: 5 }));
  const filters = {
    gameId: allowGameId ? read('gameId', () => (query.gameId === undefined
      ? undefined : objectIdParam(query.gameId, 'gameId'))) : undefined,
    minRating: rating('minRating'),
    maxRating: rating('maxRating'),
    from: read('from', () => dateParam(query, 'from')),
    to: read('to', () => dateParam(query, 'to', { endOfDay: true })),
    hasText: read('hasText', () => {
      const value = textParam(query, 'hasText');
      if (!['', 'true', 'false'].includes(value)) throw new HttpError(400, 'INVALID_QUERY', 'hasText must be true or false.');
      return value === '' ? undefined : value === 'true';
    }),
    sort: read('sort', () => {
      const value = textParam(query, 'sort') || 'newest';
      if (!REVIEW_SORTS.includes(value)) throw new HttpError(400, 'INVALID_QUERY', `sort must be one of: ${REVIEW_SORTS.join(', ')}.`);
      return value;
    }),
    page: read('page', () => intParam(query, 'page', { fallback: 1, min: 1, max: 100000 })),
    limit: read('limit', () => intParam(query, 'limit', { fallback: 20, min: 1, max: 50 })),
  };
  if (filters.minRating !== undefined && filters.maxRating !== undefined && filters.minRating > filters.maxRating) {
    fields.maxRating = 'maxRating must be at least minRating.';
  }
  if (filters.from && filters.to && filters.from >= filters.to) fields.to = 'to must not be before from.';
  const invalid = Object.keys(fields);
  if (invalid.length) {
    throw new HttpError(400, 'INVALID_QUERY', `Invalid query parameters: ${invalid.join(', ')}.`, fields);
  }
  return filters;
}

// One page of reviews for the given games, with each reviewer and game title attached.
async function listReviews(gameIds, filters) {
  const options = { ...filters };
  delete options.gameId;
  const result = await findDeveloperReviews({ gameIds, ...options });
  await Review.populate(result.reviews, [
    { path: 'user', select: 'displayName username avatarUrl' },
    { path: 'game', select: 'title' },
  ]);
  return {
    ...result,
    reviews: result.reviews.map(review => ({
      ...publicReview(review),
      game: review.game && { id: String(review.game._id), title: review.game.title },
    })),
  };
}

// The required removal reason from the request body, trimmed, 1-500 characters.
function reasonParam(req) {
  const reason = req.is('application/json') ? req.body?.reason : undefined;
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > MAX_TEXT) {
    const message = `reason must be 1-${MAX_TEXT} characters.`;
    throw new HttpError(400, 'INVALID_REASON', message, { reason: message });
  }
  return reason.trim();
}

// Builds the router mounted at /api for developer requests and the /dev dashboard.
function createDevelopersRouter({ requireAuth }) {
  const router = Router();
  // Every route here needs a developer account. Not router.use(): this router is
  // mounted at /api itself, so that would guard every other route too.
  const developerAccount = [requireAuth, requireDeveloperRole];

  // POST /api/games/:id/developer-requests: ask to be recognized as a developer of a
  // game (PBI-32, TC-DEV-01). One request per game; 409 if one already exists.
  router.post('/games/:id/developer-requests', developerAccount, async (req, res) => {
    const gameId = objectIdParam(req.params.id, 'game id');
    const justification = req.is('application/json') ? req.body?.justification : undefined;
    if (typeof justification !== 'string' || !justification.trim() || justification.trim().length > MAX_TEXT) {
      const message = `justification must be 1-${MAX_TEXT} characters.`;
      throw new HttpError(400, 'INVALID_DEVELOPER_REQUEST', message, { justification: message });
    }
    if (!await Game.exists({ _id: gameId })) throw new HttpError(404, 'GAME_NOT_FOUND', 'Game not found.');
    let request;
    try {
      request = await GameDeveloper.create({ user: req.session.userId, game: gameId, justification: justification.trim() });
    } catch (error) {
      if (error.code !== DUPLICATE_KEY) throw error;
      const existing = await GameDeveloper.findOne({ user: req.session.userId, game: gameId }).lean();
      throw new HttpError(409, 'DEVELOPER_REQUEST_EXISTS',
        `You already have a${existing?.status === 'approved' ? 'n' : ''} ${existing?.status ?? 'pending'} developer request for this game.`);
    }
    res.status(201).json({ request: ownRequest(request) });
  });

  // GET /api/games/:id/developer-requests/me: the caller's own request for a game, or null.
  router.get('/games/:id/developer-requests/me', developerAccount, async (req, res) => {
    const gameId = objectIdParam(req.params.id, 'game id');
    const request = await GameDeveloper.findOne({ user: req.session.userId, game: gameId }).lean();
    res.json({ request: request ? ownRequest(request) : null });
  });

  // GET /api/dev/games: games the caller is an approved developer of, by title.
  router.get('/dev/games', developerAccount, async (req, res) => {
    const games = await Game.find({ _id: { $in: await approvedGameIds(req.session.userId) } })
      .sort({ title: 1, _id: 1 }).lean();
    res.json({ games: games.map(gameSummary) });
  });

  // GET /api/dev/reviews: reviews across all of the caller's games, optionally narrowed
  // with gameId and the PBI-33 filters (rating range, dates, has text, sort).
  router.get('/dev/reviews', developerAccount, async (req, res) => {
    const filters = parseReviewQuery(req.query, { allowGameId: true });
    const gameIds = await approvedGameIds(req.session.userId);
    if (filters.gameId && !gameIds.some(id => String(id) === filters.gameId.toLowerCase())) throw notDeveloper();
    res.json(await listReviews(filters.gameId ? [filters.gameId] : gameIds, filters));
  });

  // GET /api/dev/games/:id/reviews: the same filters for one game the caller develops.
  router.get('/dev/games/:id/reviews', requireAuth, requireDeveloper('id'), async (req, res) => {
    const filters = parseReviewQuery(req.query, { allowGameId: false });
    if (!await Game.exists({ _id: req.params.id })) throw new HttpError(404, 'GAME_NOT_FOUND', 'Game not found.');
    res.json(await listReviews([req.params.id], filters));
  });

  // DELETE /api/dev/reviews/:reviewId: soft-delete a review that breaks the guidelines
  // (PBI-32, TC-DEV-02). The record stays so its author can see the reason, but it no
  // longer appears publicly or counts toward the game's rating.
  router.delete('/dev/reviews/:reviewId', developerAccount, async (req, res) => {
    const reviewId = objectIdParam(req.params.reviewId, 'review id');
    const reason = reasonParam(req);
    const review = await Review.findById(reviewId).lean();
    if (!review || (review.rating == null && !review.text)) throw new HttpError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
    if (!await isApprovedDeveloper(req.session.userId, review.game)) throw notDeveloper();
    const removedAt = new Date();
    // Moderation does not count as new activity by the author.
    const { modifiedCount } = await Review.updateOne({ _id: review._id, removedAt: null }, {
      $set: { removedAt, removedBy: req.session.userId, removalReason: reason },
    }, { runValidators: true, timestamps: false });
    if (!modifiedCount) throw new HttpError(409, 'REVIEW_ALREADY_REMOVED', 'This review was already removed.');
    await recalculateGameRating(review.game);
    res.json({ review: { id: String(review._id), removedAt, removalReason: reason } });
  });

  return router;
}

module.exports = {
  createDevelopersRouter, requireDeveloper, requireDeveloperRole, decideDeveloperRequest, isApprovedDeveloper, ownRequest,
};
