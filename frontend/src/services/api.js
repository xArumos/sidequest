import { ApiError } from './auth'

const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

async function request(path, { method = 'GET', body, signal } = {}) {
  let response
  try {
    response = await fetch(`${baseUrl}/api${path}`, {
      method,
      credentials: 'include',
      signal,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new ApiError('Cannot reach SideQuest. Check your connection and try again.', 0)
  }
  if (response.status === 204) return null
  const result = await response.json().catch(() => null)
  if (!response.ok) {
    const code = result?.error?.code
    const message = code === 'AUTH_NOT_CONFIGURED'
      ? 'Sign-in is temporarily unavailable. Please try again later.'
      : result?.error?.message || 'SideQuest could not complete this request.'
    // `details` keeps extra error fields, such as Steam's `retryAfter` and `privacy`.
    throw Object.assign(new ApiError(message, response.status, code), { details: result?.error ?? null })
  }
  return result
}

function query(params) {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== '' && value !== null)
  return entries.length ? `?${new URLSearchParams(entries)}` : ''
}

const id = value => encodeURIComponent(value)

// Thin wrappers over the routes documented in PRs #28-#30 and the follow and privacy API.
export const api = {
  games: ({ q, genre, platform, sort, page, limit } = {}, signal) =>
    request(`/games${query({ q, genre, platform, sort, page, limit })}`, { signal }),
  async gameCatalogSummary(signal) {
    const summary = await request('/games/catalog-summary', { signal })
    if (!Number.isSafeInteger(summary?.importedTotal) || summary.importedTotal < 0) {
      throw new ApiError('SideQuest returned an invalid catalog count.', 200)
    }
    return summary
  },
  gameFilters: signal => request('/games/filters', { signal }),
  topGames: (limit, signal) => request(`/games/top${query({ limit })}`, { signal }),
  game: (gameId, signal) => request(`/games/${id(gameId)}`, { signal }),
  reviews: (gameId, { page, limit } = {}, signal) => request(`/games/${id(gameId)}/reviews${query({ page, limit })}`, { signal }),
  myLog: (gameId, signal) => request(`/games/${id(gameId)}/log`, { signal }),
  saveLog: (gameId, changes) => request(`/games/${id(gameId)}/log`, { method: 'POST', body: changes }),
  deleteLog: logId => request(`/logs/${id(logId)}`, { method: 'DELETE' }),
  myLogs: ({ status, page, limit } = {}, signal) => request(`/me/logs${query({ status, page, limit })}`, { signal }),
  myProfile: signal => request('/me/profile', { signal }),
  updateProfile: changes => request('/me/profile', { method: 'PATCH', body: changes }),
  wishlistVisibility: signal => request('/me/wishlist-visibility', { signal }),
  setWishlistVisibility: wishlistVisibility =>
    request('/me/wishlist-visibility', { method: 'PATCH', body: { wishlistVisibility } }),
  activityVisibility: signal => request('/me/activity-visibility', { signal }),
  setActivityVisibility: activityVisibility =>
    request('/me/activity-visibility', { method: 'PATCH', body: { activityVisibility } }),
  feed: ({ page, limit } = {}, signal) => request(`/feed${query({ page, limit })}`, { signal }),
  user: (userId, signal) => request(`/users/${id(userId)}`, { signal }),
  // Account deletion (#92): `{ password }` for password accounts, `{ confirm }` for Google ones.
  deleteAccount: confirmation => request('/users/me', { method: 'DELETE', body: confirmation }),
  follow: userId => request(`/users/${id(userId)}/follow`, { method: 'POST' }),
  unfollow: userId => request(`/users/${id(userId)}/follow`, { method: 'DELETE' }),
  followers: (userId, { page, limit } = {}, signal) => request(`/users/${id(userId)}/followers${query({ page, limit })}`, { signal }),
  following: (userId, { page, limit } = {}, signal) => request(`/users/${id(userId)}/following${query({ page, limit })}`, { signal }),
  userLogs: (userId, { page, limit } = {}, signal) => request(`/users/${id(userId)}/logs${query({ page, limit })}`, { signal }),
  userWishlist: (userId, { page, limit } = {}, signal) => request(`/users/${id(userId)}/wishlist${query({ page, limit })}`, { signal }),
  // First-sign-in account type choice for a new Google account (#118). Resolves to { user }.
  chooseAccountType: ({ role, developerCertification }) =>
    request('/auth/account-type', { method: 'POST', body: { role, developerCertification } }),
  // Developer access and review moderation (PBI-32, PBI-33) and admin tooling (#93).
  myDeveloperRequest: (gameId, signal) => request(`/games/${id(gameId)}/developer-requests/me`, { signal }),
  requestDeveloperAccess: (gameId, justification) =>
    request(`/games/${id(gameId)}/developer-requests`, { method: 'POST', body: { justification } }),
  devGames: signal => request('/dev/games', { signal }),
  devReviews: ({ gameId, minRating, maxRating, from, to, hasText, sort, page, limit } = {}, signal) =>
    request(`/dev/reviews${query({ gameId, minRating, maxRating, from, to, hasText, sort, page, limit })}`, { signal }),
  removeReview: (reviewId, reason) => request(`/dev/reviews/${id(reviewId)}`, { method: 'DELETE', body: { reason } }),
  developerRequests: ({ status, page, limit } = {}, signal) =>
    request(`/admin/developer-requests${query({ status, page, limit })}`, { signal }),
  decideDeveloperRequest: (requestId, action) =>
    request(`/admin/developer-requests/${id(requestId)}/${action === 'approve' ? 'approve' : 'reject'}`, { method: 'POST' }),
  steamConnection: signal => request('/steam', { signal }),
  steamConnectUrl: `${baseUrl}/api/steam/connect`,
  disconnectSteam: () => request('/steam', { method: 'DELETE' }),
  // Steam library and achievements (#44, #45). Each can fail independently of the rest of the app.
  syncSteam: () => request('/steam/sync', { method: 'POST' }),
  steamLibrary: ({ page, sort, unmatched, unplayed } = {}, signal) =>
    request(`/steam/library${query({ page, sort, unmatched: unmatched ? 1 : undefined, unplayed: unplayed ? 1 : undefined })}`, { signal }),
  steamAchievements: (appId, signal) => request(`/steam/achievements/${id(appId)}`, { signal }),
  // #51: a user's achievement progress keyed by SideQuest game; `achievements` is null when there is nothing to show.
  userGameAchievements: (userId, gameId, signal) =>
    request(`/users/${id(userId)}/games/${id(gameId)}/achievements`, { signal }),
  // #53: compact progress for up to 50 games, `{ achievements: { [gameId]: { unlocked, total, hasAchievements, stale? } } }`.
  userAchievementsBatch: (userId, gameIds, signal) =>
    request(`/users/${id(userId)}/achievements${query({ gameIds: gameIds.join(',') })}`, { signal }),
}
