import { vi } from 'vitest'

// Default responses for every catalog/library call, shaped like the real API.
// vi.fn(impl) keeps these defaults after vi.resetAllMocks(); override per test
// with mockResolvedValueOnce / mockRejectedValueOnce.
export const emptyGames = { games: [], total: 0, page: 1, pages: 0 }
const emptyLogs = { logs: [], total: 0, page: 1, pages: 0 }
const defaultProfile = {
  id: 'user-1', displayName: 'Synthetic Player', username: null,
  avatarUrl: '', bio: '', wishlistVisibility: 'private',
}

export function createApiMock() {
  return {
    games: vi.fn(async () => emptyGames),
    gameCatalogSummary: vi.fn(async () => ({ importedTotal: 0 })),
    gameFilters: vi.fn(async () => ({ genres: [], platforms: [] })),
    topGames: vi.fn(async () => ({ games: [], minCount: 3 })),
    game: vi.fn(async () => { throw Object.assign(new Error('Game not found.'), { status: 404, code: 'GAME_NOT_FOUND' }) }),
    reviews: vi.fn(async () => ({ reviews: [], total: 0, page: 1, pages: 0 })),
    myLog: vi.fn(async () => ({ log: null })),
    saveLog: vi.fn(async () => ({ log: null })),
    deleteLog: vi.fn(async () => null),
    myLogs: vi.fn(async () => emptyLogs),
    myProfile: vi.fn(async () => ({ user: { ...defaultProfile } })),
    updateProfile: vi.fn(async changes => ({ user: { ...defaultProfile, ...changes } })),
    wishlistVisibility: vi.fn(async () => ({ wishlistVisibility: 'private' })),
    setWishlistVisibility: vi.fn(async wishlistVisibility => ({ wishlistVisibility })),
    activityVisibility: vi.fn(async () => ({ activityVisibility: 'public' })),
    setActivityVisibility: vi.fn(async activityVisibility => ({ activityVisibility })),
    feed: vi.fn(async () => ({ entries: [], total: 0, page: 1, pages: 0, followingCount: 0 })),
    follow: vi.fn(async () => ({ isFollowing: true, followerCount: 1 })),
    unfollow: vi.fn(async () => ({ isFollowing: false, followerCount: 0 })),
    followers: vi.fn(async () => ({ users: [], total: 0, page: 1, pages: 0 })),
    following: vi.fn(async () => ({ users: [], total: 0, page: 1, pages: 0 })),
    user: vi.fn(async () => { throw Object.assign(new Error('User not found.'), { status: 404, code: 'USER_NOT_FOUND' }) }),
    userLogs: vi.fn(async () => emptyLogs),
    userWishlist: vi.fn(async () => emptyLogs),
    chooseAccountType: vi.fn(async ({ role }) => ({
      user: { id: 'user-1', displayName: 'Synthetic Player', email: 'player@example.test', role, accountTypePending: false },
    })),
    myDeveloperRequest: vi.fn(async () => ({ request: null })),
    requestDeveloperAccess: vi.fn(async () => { throw new Error('Not mocked.') }),
    devGames: vi.fn(async () => ({ games: [] })),
    devReviews: vi.fn(async () => ({ reviews: [], total: 0, page: 1, pages: 0 })),
    removeReview: vi.fn(async () => { throw new Error('Not mocked.') }),
    developerRequests: vi.fn(async () => ({ requests: [], total: 0, page: 1, pages: 0 })),
    decideDeveloperRequest: vi.fn(async () => { throw new Error('Not mocked.') }),
    deleteAccount: vi.fn(async () => null),
    steamConnection: vi.fn(async () => ({ steamId: null })),
    steamConnectUrl: '/api/steam/connect',
    disconnectSteam: vi.fn(async () => null),
    syncSteam: vi.fn(async () => ({ syncedAt: '2026-11-30T12:00:00.000Z', gameCount: 0, matchedCount: 0 })),
    steamLibrary: vi.fn(async () => ({ games: [], total: 0, page: 1, pages: 0, syncedAt: null })),
    userGameAchievements: vi.fn(async () => ({ achievements: null })),
    userAchievementsBatch: vi.fn(async () => ({ achievements: {} })),
    steamAchievements: vi.fn(async () => ({
      appId: 0, unlocked: 0, total: 0, hasAchievements: false, achievements: [], fetchedAt: '2026-11-30T12:00:00.000Z', stale: false,
    })),
  }
}
