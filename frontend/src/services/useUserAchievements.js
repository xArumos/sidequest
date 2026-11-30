import { api } from './api'
import { useApi } from './useApi'

// The batch route accepts at most this many games per request.
export const MAX_BATCH_GAMES = 50

// Compact Steam achievement progress for `userId` on each of `gameIds` (#53),
// fetched once per list of games. Returns `{ [gameId]: { unlocked, total,
// hasAchievements, stale? } }`; games without progress are missing. Any failure,
// including a private profile, returns `{}` so the caller simply shows nothing.
export function useUserAchievements(userId, gameIds) {
  const key = [...new Set(gameIds)].slice(0, MAX_BATCH_GAMES).join(',')
  const result = useApi(signal => (userId && key
    ? api.userAchievementsBatch(userId, key.split(','), signal)
    : Promise.resolve({ achievements: {} })), [userId, key])
  return result.data?.achievements ?? {}
}
