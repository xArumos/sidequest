// A small in-browser stand-in for the SideQuest API, used by the accessibility and
// keyboard specs. It answers every /api route with synthetic data shaped like the
// real responses, so each page renders its populated state rather than only the
// empty one. Writes (logs, reviews, removals, sign-in) update the in-memory state.
const celeste = {
  id: 'a'.repeat(24), title: 'Synthetic Summit', slug: 'synthetic-summit', coverUrl: '', genres: ['Platform', 'Indie'],
  platforms: ['PC'], releaseDate: '2018-01-25T00:00:00.000Z', ratingAvg: 4.5, ratingCount: 4, reviewCount: 1,
  summary: 'Climb a synthetic mountain.',
}
const hades = { ...celeste, id: 'b'.repeat(24), title: 'Synthetic Underworld', slug: 'synthetic-underworld', genres: ['Action'] }
export const games = [celeste, hades]

export const viewer = {
  id: 'synthetic-browser-user', displayName: 'Synthetic Browser Player', email: 'browser@example.test',
  username: 'synthetic_player', avatarUrl: '', bio: 'Plays synthetic games.', authMethod: 'password', admin: true, role: 'developer',
}
const other = { id: 'synthetic-other-user', displayName: 'Other Synthetic Player', username: null, avatarUrl: '' }
const otherProfile = { ...other, bio: 'Also synthetic.', wishlistVisibility: 'public', activityVisibility: 'public',
  followerCount: 1, followingCount: 0, isFollowing: false }

const review = {
  id: 'synthetic-review', rating: 2, text: 'Synthetic review text.', createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z', user: other, game: { id: celeste.id, title: celeste.title },
}
const request = {
  id: 'synthetic-request', status: 'pending', justification: 'Synthetic level designer.', requestedAt: '2026-11-01T00:00:00.000Z',
  decidedAt: null, decidedBy: null, user: other, game: { id: hades.id, title: hades.title },
}
const steamAccount = { steamId: '76561190000000000', personaName: 'Synthetic Steam Player', avatarUrl: '', profileUrl: '' }
const steamGames = [
  { appId: 1, name: celeste.title, gameId: celeste.id, playtimeMinutes: 0, lastPlayedAt: null, iconUrl: '' },
  { appId: 2, name: 'Unmatched Synthetic App', gameId: null, playtimeMinutes: 95, lastPlayedAt: '2026-10-01T00:00:00.000Z', iconUrl: '' },
]
const listOf = (key, items) => ({ [key]: items, total: items.length, page: 1, pages: items.length ? 1 : 0 })

// `steam: true` links a synthetic Steam account with two owned games.
export async function mockApi(page, { signedIn = false, steam = false } = {}) {
  const state = { signedIn, logs: new Map([[hades.id, { id: 'log-hades', game: hades.id, status: 'backlog', rating: null, text: '' }]]), removed: false }
  const logFor = gameId => state.logs.get(gameId) ?? null
  const myLogs = status => [...state.logs.values()]
    .filter(log => !status || log.status === status)
    .map(log => ({ ...log, game: games.find(game => game.id === log.game), updatedAt: '2026-10-02T00:00:00.000Z' }))

  await page.route(/\/api\//, async route => {
    const req = route.request()
    const method = req.method()
    const url = new URL(req.url())
    const path = url.pathname.replace(/^\/api/, '')
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    const error = (status, code, message) => json({ error: { code, message } }, status)
    const signedInOnly = body => (state.signedIn ? json(body) : error(401, 'UNAUTHENTICATED', 'Please sign in.'))
    let match

    if (path === '/auth/me') return state.signedIn ? json({ user: viewer }) : error(401, 'UNAUTHENTICATED', 'Please sign in.')
    if (path === '/auth/login' || path === '/auth/register') { state.signedIn = true; return json({ user: viewer }) }
    if (path === '/auth/logout') { state.signedIn = false; return route.fulfill({ status: 204, body: '' }) }

    if (path === '/games/filters') return json({ genres: ['Action', 'Indie', 'Platform'], platforms: ['PC'] })
    if (path === '/games/top') return json({ games, minCount: 3 })
    if (path === '/games') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      return json(listOf('games', games.filter(game => game.title.toLowerCase().includes(q))))
    }
    if ((match = path.match(/^\/games\/([^/]+)\/log$/))) {
      if (method === 'POST') {
        const changes = req.postDataJSON()
        const log = { id: `log-${match[1]}`, game: match[1], status: null, rating: null, text: '', ...logFor(match[1]), ...changes }
        state.logs.set(match[1], log)
        return json({ log })
      }
      return signedInOnly({ log: logFor(match[1]) })
    }
    if ((match = path.match(/^\/games\/([^/]+)\/reviews$/))) return json(listOf('reviews', match[1] === celeste.id ? [review] : []))
    if (path.match(/^\/games\/[^/]+\/developer-requests\/me$/)) return signedInOnly({ request: null })
    if ((match = path.match(/^\/games\/([^/]+)$/))) {
      const game = games.find(item => item.id === match[1])
      return game ? json({ game }) : error(404, 'GAME_NOT_FOUND', 'Game not found.')
    }
    if ((match = path.match(/^\/logs\/(.+)$/)) && method === 'DELETE') {
      for (const [gameId, log] of state.logs) if (log.id === match[1]) state.logs.delete(gameId)
      return route.fulfill({ status: 204, body: '' })
    }

    if (path === '/me/logs') return signedInOnly(listOf('logs', myLogs(url.searchParams.get('status'))))
    if (path === '/me/profile') return signedInOnly({ user: { ...viewer, wishlistVisibility: 'private' } })
    if (path === '/me/wishlist-visibility') return signedInOnly({ wishlistVisibility: method === 'PATCH' ? req.postDataJSON().wishlistVisibility : 'private' })
    if (path === '/me/activity-visibility') return signedInOnly({ activityVisibility: method === 'PATCH' ? req.postDataJSON().activityVisibility : 'public' })
    if (path === '/feed') return signedInOnly({ ...listOf('entries', [{ id: 'feed-1', rating: 4, text: 'Synthetic feed review.', status: 'played',
      updatedAt: '2026-10-02T00:00:00.000Z', game: celeste, user: other }]), followingCount: 1 })

    if (path === '/users/me' && method === 'DELETE') { state.signedIn = false; return route.fulfill({ status: 204, body: '' }) }
    if ((match = path.match(/^\/users\/([^/]+)(\/.*)?$/))) {
      if (match[1] !== other.id && match[1] !== viewer.id) return error(404, 'USER_NOT_FOUND', 'User not found.')
      const rest = match[2] ?? ''
      if (rest === '') return json({ user: match[1] === other.id ? otherProfile : { ...otherProfile, ...viewer } })
      if (rest === '/logs') return json(listOf('logs', [{ id: 'l2', game: hades, rating: 5, text: 'Synthetic history.', status: 'played', updatedAt: '2026-10-01T00:00:00.000Z' }]))
      if (rest === '/wishlist') return json(listOf('logs', [{ id: 'l1', game: celeste, status: 'wishlist' }]))
      if (rest === '/followers' || rest === '/following') return json(listOf('users', [viewer]))
      if (rest === '/follow') return json({ isFollowing: method === 'POST', followerCount: method === 'POST' ? 2 : 1 })
      if (rest.endsWith('/achievements')) return json({ achievements: null })
    }

    if (path === '/dev/games') return signedInOnly({ games })
    if (path === '/dev/reviews') return signedInOnly(listOf('reviews', state.removed ? [] : [review]))
    if (path.startsWith('/dev/reviews/') && method === 'DELETE') { state.removed = true; return json({ review: { id: review.id } }) }
    if (path === '/admin/developer-requests') return signedInOnly(listOf('requests', [request]))

    if (path === '/steam') return signedInOnly(steam ? steamAccount : { steamId: null })
    if (path === '/steam/library') return signedInOnly({ ...listOf('games', steam ? steamGames : []), syncedAt: steam ? '2026-11-01T00:00:00.000Z' : null })

    return error(404, 'NOT_FOUND', `No synthetic response for ${method} ${url.pathname}`)
  })
  return state
}

// Every route in src/App.jsx with a concrete path. `signedIn` marks pages that
// redirect signed-out visitors to /login.
export const routes = [
  { path: '/', name: 'home' },
  { path: '/login', name: 'login', signedOutOnly: true },
  { path: '/register', name: 'register', signedOutOnly: true },
  { path: '/games', name: 'games' },
  { path: `/games/${celeste.id}`, name: 'game detail' },
  { path: '/rankings', name: 'rankings' },
  { path: `/users/${other.id}`, name: 'user profile' },
  { path: `/users/${other.id}/followers`, name: 'followers' },
  { path: `/users/${other.id}/following`, name: 'following' },
  { path: '/profile', name: 'profile', signedIn: true },
  { path: '/profile/edit', name: 'edit profile', signedIn: true },
  { path: '/wishlist', name: 'wishlist', signedIn: true },
  { path: '/backlog', name: 'backlog', signedIn: true },
  { path: '/steam', name: 'Steam library', signedIn: true, steam: true },
  { path: '/dev', name: 'developer reviews', signedIn: true },
  { path: '/admin', name: 'admin', signedIn: true },
  { path: '/no-such-page', name: 'not found' },
]
export { celeste, hades, other }
