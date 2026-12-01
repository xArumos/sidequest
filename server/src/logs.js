// Ratings, reviews and play status (PBI-05 to 10, 17-21).
// A "log" is one user's record for one game: a 1-5 star rating, review text and a
// status (playing, played, backlog or wishlist), any of which may be empty. Logs are
// stored in the Review collection, one per user and game (a unique index enforces it).
// Every write that changes a rating recalculates the game's stored average.
const { Router } = require('express');
const Game = require('sidequest-database/models/Game');
const Review = require('sidequest-database/models/Review');
const { recalculateGameRating } = require('sidequest-database/ratings');
const { HttpError, intParam, objectIdParam, DUPLICATE_KEY } = require('./http');

// The only fields a client may send when creating or editing a log.
const LOG_FIELDS = ['rating', 'text', 'status'];

// The signed-in user's own record: rating, review text, and play status.
function ownLog(log) {
  return {
    id: String(log._id),
    game: String(log.game),
    rating: log.rating ?? null,
    text: log.text ?? '',
    status: log.status ?? null,
    // Set when a developer removed the review; only the author sees this record.
    removed: log.removedAt ? { at: log.removedAt, reason: log.removalReason ?? '' } : null,
    createdAt: log.createdAt,
    updatedAt: log.updatedAt,
  };
}

// What anyone may see of someone else's review. Status is left out because a
// wishlist entry is private unless its owner shares it.
function publicReview(log) {
  const { user } = log;
  return {
    id: String(log._id),
    rating: log.rating ?? null,
    text: log.text ?? '',
    createdAt: log.createdAt,
    updatedAt: log.updatedAt,
    user: user && {
      id: String(user._id), displayName: user.displayName, username: user.username ?? null, avatarUrl: user.avatarUrl ?? '',
    },
  };
}

// A 400 for a malformed log body, with a message saying which rule it broke.
const invalid = message => new HttpError(400, 'INVALID_LOG', message);

// Turn a request body into a Mongo update. A missing key leaves the field alone;
// null clears it. Review text is stored as plain text and never rendered as HTML.
function parseLogBody(req) {
  const body = req.body;
  if (!req.is('application/json') || !body || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('Send a JSON object with rating, text, or status.');
  }
  const keys = Object.keys(body);
  const unknown = keys.filter(key => !LOG_FIELDS.includes(key));
  if (unknown.length) throw invalid(`Unknown field: ${unknown.join(', ')}.`);
  if (!keys.length) throw invalid('Send at least one of rating, text, or status.');

  const $set = {};
  const $unset = {};
  if ('rating' in body) {
    if (body.rating === null) $unset.rating = '';
    else if (Number.isInteger(body.rating) && body.rating >= 1 && body.rating <= 5) $set.rating = body.rating;
    else throw invalid('Rating must be a whole number from 1 to 5, or null.');
  }
  if ('text' in body) {
    if (body.text === null) $set.text = '';
    else if (typeof body.text === 'string' && body.text.trim().length <= 2000) $set.text = body.text.trim();
    else throw invalid('Review text must be at most 2000 characters, or null.');
  }
  if ('status' in body) {
    if (body.status === null) $unset.status = '';
    else if (Review.STATUSES.includes(body.status)) $set.status = body.status;
    else throw invalid(`Status must be one of: ${Review.STATUSES.join(', ')}, or null.`);
  }
  return { update: { $set, $unset }, ratingChanged: 'rating' in body, contentChanged: 'rating' in body || 'text' in body };
}

// A review removed by a developer can't be edited back into view. Its author may
// still change the play status or delete the whole record.
const reviewRemoved = () => new HttpError(409, 'REVIEW_REMOVED',
  'A developer removed this review, so its rating and text can no longer be changed. You can delete it instead.');

// True when a log has no rating, no text and no status, so there's nothing left to keep.
const isEmpty = log => log.rating == null && !log.text && !log.status;

// Delete a record that no longer holds anything. The filter re-checks emptiness so
// a concurrent write that just added content isn't lost.
async function deleteIfEmpty(log) {
  if (!isEmpty(log)) return false;
  await Review.deleteOne({
    _id: log._id, rating: null, text: { $in: ['', null] }, status: null,
  });
  return true;
}

// Builds the router mounted at /api. Writes need a session; ownership is checked
// against the session user, never against anything the client sends.
function createLogsRouter({ requireAuth }) {
  const router = Router();

  // POST /api/games/:id/log: create or update the caller's record for a game (PBI-05
  // to PBI-07; also adds and removes wishlist/backlog via status, PBI-17/18/20/21).
  // 201 when created, 200 when updated, and { log: null } if the update emptied it.
  router.post('/games/:id/log', requireAuth, async (req, res) => {
    const gameId = objectIdParam(req.params.id, 'game id');
    const { update, ratingChanged, contentChanged } = parseLogBody(req);
    if (!await Game.exists({ _id: gameId })) throw new HttpError(404, 'GAME_NOT_FOUND', 'Game not found.');

    const filter = { user: req.session.userId, game: gameId };
    if (contentChanged && await Review.exists({ ...filter, removedAt: { $ne: null } })) throw reviewRemoved();
    let result;
    for (let attempt = 0; ; attempt += 1) {
      try {
        result = await Review.findOneAndUpdate(filter, update, {
          upsert: true, returnDocument: 'after', runValidators: true, includeResultMetadata: true, lean: true,
        });
        break;
      } catch (error) {
        // Two first-time saves for the same game raced on the unique index; the retry updates.
        if (error.code !== DUPLICATE_KEY || attempt > 0) throw error;
      }
    }
    const log = result.value;
    const created = !result.lastErrorObject?.updatedExisting;
    const deleted = await deleteIfEmpty(log);
    if (ratingChanged || deleted) await recalculateGameRating(gameId);
    if (deleted) return res.json({ log: null });
    return res.status(created ? 201 : 200).json({ log: ownLog(log) });
  });

  // GET /api/games/:id/log: the caller's own record for this game, or null.
  router.get('/games/:id/log', requireAuth, async (req, res) => {
    const gameId = objectIdParam(req.params.id, 'game id');
    const log = await Review.findOne({ user: req.session.userId, game: gameId }).lean();
    res.json({ log: log ? ownLog(log) : null });
  });

  // Public reviews for a game page (PBI-09): anything with a rating or text that a
  // developer has not removed, newest first.
  router.get('/games/:id/reviews', async (req, res) => {
    const gameId = objectIdParam(req.params.id, 'game id');
    const page = intParam(req.query, 'page', { fallback: 1, min: 1, max: 100000 });
    const limit = intParam(req.query, 'limit', { fallback: 20, min: 1, max: 50 });
    if (!await Game.exists({ _id: gameId })) throw new HttpError(404, 'GAME_NOT_FOUND', 'Game not found.');
    const filter = { game: gameId, removedAt: null, $or: [{ rating: { $ne: null } }, { text: { $gt: '' } }] };
    const [reviews, total] = await Promise.all([
      Review.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('user', 'displayName username avatarUrl')
        .lean(),
      Review.countDocuments(filter),
    ]);
    res.json({ reviews: reviews.map(publicReview), total, page, pages: Math.ceil(total / limit) });
  });

  // Loads the log named in the URL and enforces ownership: 404 if it doesn't exist,
  // 403 if it belongs to someone else.
  async function findOwnLog(req) {
    const log = await Review.findById(objectIdParam(req.params.id, 'log id'));
    if (!log) throw new HttpError(404, 'LOG_NOT_FOUND', 'Log not found.');
    if (String(log.user) !== req.session.userId) {
      throw new HttpError(403, 'FORBIDDEN', 'You can only change your own ratings and reviews.');
    }
    return log;
  }

  // PATCH /api/logs/:id: edit one's own record (PBI-08). Same body rules as POST.
  router.patch('/logs/:id', requireAuth, async (req, res) => {
    const log = await findOwnLog(req);
    const { update, ratingChanged, contentChanged } = parseLogBody(req);
    if (contentChanged && log.removedAt) throw reviewRemoved();
    const updated = await Review.findOneAndUpdate({ _id: log._id }, update, {
      returnDocument: 'after', runValidators: true, lean: true,
    });
    if (!updated) throw new HttpError(404, 'LOG_NOT_FOUND', 'Log not found.');
    const deleted = await deleteIfEmpty(updated);
    if (ratingChanged || deleted) await recalculateGameRating(log.game);
    res.json({ log: deleted ? null : ownLog(updated) });
  });

  // DELETE /api/logs/:id: delete one's own record and update the game's rating (204).
  router.delete('/logs/:id', requireAuth, async (req, res) => {
    const log = await findOwnLog(req);
    await log.deleteOne();
    await recalculateGameRating(log.game);
    res.sendStatus(204);
  });

  return router;
}

module.exports = { createLogsRouter, ownLog, publicReview };
