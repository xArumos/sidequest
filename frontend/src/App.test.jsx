import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import App from './App'
import { auth, ApiError } from './services/auth'
import { api } from './services/api'

vi.mock('./services/auth', async importOriginal => ({
  ...await importOriginal(), auth: { me: vi.fn(), login: vi.fn(), logout: vi.fn() },
}))
vi.mock('./services/api', async () => ({ api: (await import('./test/apiMock')).createApiMock() }))
vi.mock('./components/GoogleSignIn', () => ({ default: ({ onCredential, busy }) =>
  <button disabled={busy} onClick={() => onCredential('google-test-credential')}>Continue with Google</button>,
}))
const user = { id: 'user-1', displayName: 'Synthetic Player', email: 'player@example.test', avatarUrl: '' }
function visit(path = '/') {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
}
beforeEach(() => {
  vi.resetAllMocks()
  auth.me.mockRejectedValue(new ApiError('Please sign in.', 401))
})

it('[TC-FE-APP-01] has one pair of homepage authentication links and no fixture statistics', async () => {
  visit()
  await screen.findByRole('heading', { name: /rate, review, and track/i })
  expect(screen.getAllByRole('link', { name: /^join now$/i })).toHaveLength(1)
  expect(screen.getAllByRole('link', { name: /^log in$/i })).toHaveLength(1)
  expect(screen.queryByText('Elden Ring')).not.toBeInTheDocument()
  expect(screen.queryByText('1.7k')).not.toBeInTheDocument()
})
it('[TC-LOGIN-01] waits for session restoration before redirecting protected routes', async () => {
  let resolve
  auth.me.mockReturnValue(new Promise(done => { resolve = done }))
  visit('/profile')
  expect(screen.getByRole('status')).toHaveTextContent('Checking your session')
  resolve(user)
  expect(await screen.findByRole('heading', { name: user.displayName })).toBeInTheDocument()
})
it('[TC-FE-APP-04] redirects signed-out users to the real sign-in flow', async () => {
  visit('/wishlist')
  expect(await screen.findByRole('heading', { name: /sign in to continue/i })).toBeInTheDocument()
  expect(screen.getByLabelText('Password')).toBeInTheDocument()
})
it('[TC-FE-APP-06] creates account through the same Google authentication contract', async () => {
  auth.login.mockResolvedValue(user)
  visit('/register')
  await userEvent.click(await screen.findByRole('button', { name: /continue with google/i }))
  expect(auth.login).toHaveBeenCalledWith('google-test-credential')
  expect(await screen.findByRole('heading', { name: user.displayName })).toBeInTheDocument()
})
it('[TC-FE-APP-08] retains sign-in errors without pretending authentication succeeded', async () => {
  auth.login.mockRejectedValue(new ApiError('Google sign-in could not be verified.', 401))
  visit('/login')
  await userEvent.click(await screen.findByRole('button', { name: /continue with google/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified')
  expect(screen.queryByRole('button', { name: /log out/i })).not.toBeInTheDocument()
})
it('[TC-LOGIN-02] keeps the account visible when logout fails and clears it on successful retry', async () => {
  auth.me.mockResolvedValue(user)
  auth.logout.mockRejectedValueOnce(new ApiError('Cannot reach SideQuest.', 0)).mockResolvedValueOnce(null)
  visit('/profile')
  await screen.findByRole('heading', { name: user.displayName })
  await userEvent.click(screen.getByRole('button', { name: /log out/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach')
  expect(screen.getByRole('heading', { name: user.displayName })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /log out/i }))
  expect(await screen.findByRole('heading', { name: /sign in to continue/i })).toBeInTheDocument()
})
it('[TC-FE-APP-12] allows retry after a session connection failure', async () => {
  auth.me.mockRejectedValueOnce(new ApiError('Cannot reach SideQuest.', 0)).mockResolvedValueOnce(user)
  visit('/profile')
  await userEvent.click(await screen.findByRole('button', { name: /retry connection/i }))
  expect(await screen.findByRole('heading', { name: user.displayName })).toBeInTheDocument()
})
const celeste = {
  id: 'a'.repeat(24), title: 'Celeste', slug: 'celeste', coverUrl: '', genres: ['Platform', 'Indie'], platforms: ['PC'],
  releaseDate: '2018-01-25T00:00:00.000Z', ratingAvg: 4.5, ratingCount: 4,
}
const page = games => ({ games, total: games.length, page: 1, pages: games.length ? 1 : 0 })
const lastCall = mock => mock.mock.calls.at(-1)[0]

it('[TC-FE-APP-14] loads the catalog and sends search, filter, and sort changes to the API', async () => {
  api.games.mockResolvedValue(page([celeste]))
  api.gameFilters.mockResolvedValue({ genres: ['Indie', 'Platform'], platforms: ['PC', 'Switch'] })
  visit('/games')
  expect(await screen.findByRole('heading', { name: 'Celeste' })).toBeInTheDocument()
  expect(screen.getByText('1 game found')).toBeInTheDocument()
  expect(lastCall(api.games)).toMatchObject({ q: '', genre: '', platform: '', sort: 'title', page: 1 })

  await userEvent.type(screen.getByRole('searchbox'), 'cel')
  await waitFor(() => expect(lastCall(api.games)).toMatchObject({ q: 'cel' }))
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: /filter by genre/i }), 'Indie')
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /sort games/i }), 'top')
  await waitFor(() => expect(lastCall(api.games)).toMatchObject({ q: 'cel', genre: 'Indie', sort: 'top' }))

  await userEvent.click(screen.getByRole('button', { name: /reset filters/i }))
  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(screen.getByRole('combobox', { name: /sort games/i })).toHaveValue('title')
  await waitFor(() => expect(lastCall(api.games)).toMatchObject({ q: '', genre: '', sort: 'title' }))
})
it('[TC-SORT-03] shows an empty result instead of an error when nothing matches', async () => {
  visit('/games')
  expect(await screen.findByRole('heading', { name: /no games match/i })).toBeInTheDocument()
})
it('[TC-FE-APP-15] sends signed-out visitors to log in when they try to wishlist a game', async () => {
  api.games.mockResolvedValue(page([celeste]))
  visit('/games')
  await userEvent.click(await screen.findByRole('button', { name: '+ Wishlist' }))
  expect(await screen.findByRole('heading', { name: /sign in to continue/i })).toBeInTheDocument()
  expect(api.saveLog).not.toHaveBeenCalled()
})
it('[TC-USRDATA-01] adds a game to the wishlist from the catalog for a signed-in user', async () => {
  auth.me.mockResolvedValue(user)
  api.games.mockResolvedValue(page([celeste]))
  api.saveLog.mockResolvedValue({ log: { id: 'log-1', game: celeste.id, status: 'wishlist' } })
  visit('/games')
  await userEvent.click(await screen.findByRole('button', { name: '+ Wishlist' }))
  expect(api.saveLog).toHaveBeenCalledWith(celeste.id, { status: 'wishlist' })
  expect(await screen.findByRole('button', { name: 'Wishlisted' })).toHaveAttribute('aria-pressed', 'true')
})
it('[TC-RATE-01] submits a rating and review from the game page and refreshes the game', async () => {
  auth.me.mockResolvedValue(user)
  api.game.mockResolvedValue({ game: { ...celeste, summary: 'Climb the mountain.', reviewCount: 0 } })
  api.saveLog.mockResolvedValue({ log: { id: 'log-1', game: celeste.id, rating: 4, text: 'Tough.' } })
  visit(`/games/${celeste.id}`)
  expect(await screen.findByRole('heading', { name: 'Celeste' })).toBeInTheDocument()
  expect(screen.getByText('Based on 4 community ratings')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Rate 4 stars' }))
  await userEvent.type(screen.getByRole('textbox'), 'Tough.')
  const loads = api.game.mock.calls.length
  await userEvent.click(screen.getByRole('button', { name: /submit review/i }))
  expect(api.saveLog).toHaveBeenCalledWith(celeste.id, { rating: 4, text: 'Tough.' })
  await waitFor(() => expect(api.game.mock.calls.length).toBeGreaterThan(loads))
})
it('[TC-RATE-03] deletes the signed-in user’s own review', async () => {
  auth.me.mockResolvedValue(user)
  api.game.mockResolvedValue({ game: { ...celeste, summary: '', reviewCount: 1 } })
  api.myLog.mockResolvedValue({ log: { id: 'log-1', game: celeste.id, rating: 5, text: 'Loved it.', status: null } })
  visit(`/games/${celeste.id}`)
  await userEvent.click(await screen.findByRole('button', { name: /delete my review/i }))
  expect(api.deleteLog).toHaveBeenCalledWith('log-1')
})
it('[TC-STEAM-01] shows the signed-in user’s Steam achievement progress on the game page', async () => {
  auth.me.mockResolvedValue(user)
  api.game.mockResolvedValue({ game: { ...celeste, summary: '', reviewCount: 0 } })
  api.userGameAchievements.mockResolvedValue({ achievements: {
    appId: '504230', unlocked: 12, total: 40, hasAchievements: true, achievements: [], fetchedAt: '2026-11-30T12:00:00.000Z', stale: true,
  } })
  visit(`/games/${celeste.id}`)
  expect(await screen.findByRole('progressbar', { name: 'Steam achievements: 12 of 40 unlocked' })).toBeInTheDocument()
  expect(screen.getByText('12 / 40 achievements')).toBeInTheDocument()
  expect(screen.getByRole('note')).toHaveTextContent('Steam data may be out of date')
  expect(api.userGameAchievements).toHaveBeenCalledWith(user.id, celeste.id, expect.anything())
})
it('[TC-STEAM-02] still renders the game page when the Steam achievements call fails', async () => {
  auth.me.mockResolvedValue(user)
  api.game.mockResolvedValue({ game: { ...celeste, summary: '', reviewCount: 0 } })
  api.userGameAchievements.mockRejectedValue(new ApiError('Steam is unavailable right now.', 503, 'STEAM_UNAVAILABLE'))
  visit(`/games/${celeste.id}`)
  expect(await screen.findByRole('heading', { name: 'Celeste' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Rate and review' })).toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(screen.queryByText(/achievements/)).not.toBeInTheDocument()
})
it('[TC-FE-APP-17] shows public reviews with links to the reviewer profiles', async () => {
  api.game.mockResolvedValue({ game: { ...celeste, summary: '', reviewCount: 1 } })
  api.reviews.mockResolvedValue({ reviews: [{ id: 'r1', rating: 3, text: 'Fine.', createdAt: '2026-10-01T00:00:00.000Z',
    user: { id: 'u2', displayName: 'Other Player', username: null, avatarUrl: '' } }], total: 1, page: 1, pages: 1 })
  visit(`/games/${celeste.id}`)
  expect(await screen.findByRole('link', { name: 'Other Player' })).toHaveAttribute('href', '/users/u2')
  expect(screen.getByText('Fine.')).toBeInTheDocument()
  expect(screen.getByText(/to rate this game or add it to your lists/i)).toBeInTheDocument()
})
it('[TC-FE-PRIVACY-01] shows a private wishlist as private without listing its games', async () => {
  api.user.mockResolvedValue({ user: { id: 'u2', displayName: 'Other Player', username: 'other', avatarUrl: '', bio: '', wishlistVisibility: 'private' } })
  api.userWishlist.mockRejectedValue(new ApiError("This user's wishlist is private.", 403, 'WISHLIST_PRIVATE'))
  visit('/users/u2')
  expect(await screen.findByRole('heading', { name: 'Other Player' })).toBeInTheDocument()
  expect(await screen.findByText('This wishlist is private.')).toBeInTheDocument()
})
it('[TC-WISH-01] shows a public wishlist and the player’s history', async () => {
  api.user.mockResolvedValue({ user: { id: 'u2', displayName: 'Other Player', username: null, avatarUrl: '', bio: '', wishlistVisibility: 'public' } })
  api.userWishlist.mockResolvedValue({ logs: [{ id: 'l1', game: celeste, status: 'wishlist' }], total: 1, page: 1, pages: 1 })
  api.userLogs.mockResolvedValue({ logs: [{ id: 'l2', game: { ...celeste, id: 'b'.repeat(24), title: 'Hades' }, rating: 5, text: '', status: 'played', updatedAt: '2026-10-01T00:00:00.000Z' }], total: 1, page: 1, pages: 1 })
  visit('/users/u2')
  expect(await screen.findByRole('link', { name: 'Celeste' })).toBeInTheDocument()
  expect(await screen.findByRole('link', { name: 'Hades' })).toBeInTheDocument()
})
it('[TC-FRIEND-01] follows another player from their profile', async () => {
  auth.me.mockResolvedValue(user)
  api.user.mockResolvedValue({ user: { id: 'u2', displayName: 'Other Player', username: null, avatarUrl: '', bio: '', wishlistVisibility: 'public', followerCount: 0, followingCount: 2, isFollowing: false } })
  api.follow.mockResolvedValue({ isFollowing: true, followerCount: 1 })
  visit('/users/u2')
  await userEvent.click(await screen.findByRole('button', { name: 'Follow' }))
  expect(api.follow).toHaveBeenCalledWith('u2')
  expect(await screen.findByRole('link', { name: '1 follower' })).toHaveAttribute('href', '/users/u2/followers')
})
it('[TC-FRIEND-01] shows your own follow counts without a follow button', async () => {
  auth.me.mockResolvedValue(user)
  api.user.mockResolvedValue({ user: { id: user.id, displayName: user.displayName, followerCount: 5, followingCount: 2, isFollowing: false } })
  visit('/profile')
  expect(await screen.findByRole('link', { name: '5 followers' })).toHaveAttribute('href', `/users/${user.id}/followers`)
  expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument()
})
it('[TC-FE-PRIVACY-02] reports an unknown player', async () => {
  visit('/users/unknown')
  expect(await screen.findByRole('heading', { name: /player not found/i })).toBeInTheDocument()
})
it.each([['wishlist', '/wishlist'], ['backlog', '/backlog']])('[TC-USRDATA-02-%s] lists the %s and removes a game from it', async (status, path) => {
  auth.me.mockResolvedValue(user)
  api.myLogs.mockImplementation(async ({ status: requested } = {}) => (requested === status
    ? { logs: [{ id: 'l1', game: celeste, status }], total: 1, page: 1, pages: 1 }
    : { logs: [], total: 0, page: 1, pages: 0 }))
  visit(path)
  await userEvent.click(await screen.findByRole('button', { name: `Remove from ${status}` }))
  expect(api.saveLog).toHaveBeenCalledWith(celeste.id, { status: null })
})
it('[TC-FE-UNAVAILABLE-DETAIL] reports a game that is not in the catalog', async () => {
  visit('/games/unknown')
  expect(await screen.findByRole('heading', { name: /game not found/i })).toBeInTheDocument()
})
it('[TC-FE-APP-16] saves wishlist visibility and confirms the server value', async () => {
  auth.me.mockResolvedValue(user)
  visit('/profile/edit')
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: /wishlist visibility/i }), 'public')
  await userEvent.click(screen.getByRole('button', { name: /save changes/i }))
  expect(api.setWishlistVisibility).toHaveBeenCalledWith('public')
  expect(await screen.findByText('Privacy settings saved.')).toBeInTheDocument()
  expect(api.setActivityVisibility).not.toHaveBeenCalled()
})
it('[TC-FE-PRIVACY-03] saves activity visibility, including followers-only', async () => {
  auth.me.mockResolvedValue(user)
  api.wishlistVisibility.mockResolvedValue({ wishlistVisibility: 'followers' })
  visit('/profile/edit')
  const activity = await screen.findByRole('combobox', { name: /activity visibility/i })
  expect(activity).toHaveValue('public')
  expect(screen.getByRole('combobox', { name: /wishlist visibility/i })).toHaveValue('followers')
  await userEvent.selectOptions(activity, 'followers')
  await userEvent.click(screen.getByRole('button', { name: /save changes/i }))
  expect(api.setActivityVisibility).toHaveBeenCalledWith('followers')
  expect(api.setWishlistVisibility).not.toHaveBeenCalled()
  expect(await screen.findByText('Privacy settings saved.')).toBeInTheDocument()
  expect(activity).toHaveValue('followers')
})
it('[TC-FE-PRIVACY-04] keeps the selection and reports a failed privacy save', async () => {
  auth.me.mockResolvedValue(user)
  api.setActivityVisibility.mockRejectedValueOnce(new ApiError('Cannot reach SideQuest.', 0))
  visit('/profile/edit')
  const activity = await screen.findByRole('combobox', { name: /activity visibility/i })
  await userEvent.selectOptions(activity, 'private')
  await userEvent.click(screen.getByRole('button', { name: /save changes/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach')
  expect(activity).toHaveValue('private')
})
it.each([
  ['private', "This player's activity is private."],
  ['followers', "Only followers can see this player's activity."],
])('[TC-FE-PRIVACY-05-%s] explains restricted activity on a profile', async (activityVisibility, text) => {
  api.user.mockResolvedValue({ user: { id: 'u2', displayName: 'Other Player', username: null, avatarUrl: '', bio: '',
    wishlistVisibility: activityVisibility, activityVisibility, followerCount: 0, followingCount: 0, isFollowing: false } })
  api.userLogs.mockRejectedValue(new ApiError(text, 403, 'ACTIVITY_PRIVATE'))
  api.userWishlist.mockRejectedValue(new ApiError('Hidden.', 403, 'WISHLIST_PRIVATE'))
  visit('/users/u2')
  expect(await screen.findByText(text)).toBeInTheDocument()
  expect(screen.getByText(activityVisibility === 'followers' ? 'Only followers can see this wishlist.' : 'This wishlist is private.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
it('[TC-FEED-01] shows followed players’ activity on the home page for signed-in users', async () => {
  auth.me.mockResolvedValue(user)
  api.feed.mockResolvedValue({ entries: [
    { id: 'f1', rating: 4, text: 'So good.', status: 'played', updatedAt: '2026-10-02T00:00:00.000Z', game: celeste,
      user: { id: 'u2', displayName: 'Other Player', username: null, avatarUrl: '' } },
    { id: 'f2', rating: null, text: '', status: 'playing', updatedAt: '2026-10-01T00:00:00.000Z', game: { ...celeste, id: 'b'.repeat(24), title: 'Hades' },
      user: { id: 'u3', displayName: 'Third Player', username: null, avatarUrl: '' } },
  ], total: 2, page: 1, pages: 1 })
  visit('/')
  const feed = await screen.findByRole('region', { name: /from players you follow/i })
  expect(await within(feed).findByText('So good.')).toBeInTheDocument()
  expect(within(feed).getByRole('link', { name: 'Other Player' })).toHaveAttribute('href', '/users/u2')
  expect(within(feed).getByRole('link', { name: 'Celeste' })).toHaveAttribute('href', `/games/${celeste.id}`)
  expect(within(feed).getByLabelText('4 out of 5 stars')).toBeInTheDocument()
  expect(feed).toHaveTextContent('Other Player reviewed Celeste')
  expect(feed).toHaveTextContent('Third Player is playing Hades')
  expect(api.feed).toHaveBeenCalledWith({ page: 1, limit: 10 }, expect.anything())
})
it('[TC-FEED-02] prompts a viewer who follows nobody to follow players', async () => {
  auth.me.mockResolvedValue(user)
  visit('/')
  expect(await screen.findByText(/follow players from their profiles/i)).toBeInTheDocument()
  expect(screen.queryByText('No recent activity from players you follow.')).not.toBeInTheDocument()
})
it('reports no recent activity when the viewer already follows players', async () => {
  auth.me.mockResolvedValue(user)
  api.feed.mockResolvedValue({ entries: [], total: 0, page: 1, pages: 0, followingCount: 2 })
  visit('/')
  expect(await screen.findByText('No recent activity from players you follow.')).toBeInTheDocument()
  expect(screen.queryByText(/follow players from their profiles/i)).not.toBeInTheDocument()
})
it('[TC-FEED-03] does not load the feed for signed-out visitors', async () => {
  visit('/')
  await screen.findByRole('heading', { name: /rate, review, and track/i })
  expect(screen.queryByRole('region', { name: /from players you follow/i })).not.toBeInTheDocument()
  expect(api.feed).not.toHaveBeenCalled()
})
it('[TC-FE-APP-18] handles unmatched routes', async () => {
  visit('/missing')
  expect(await screen.findByRole('heading', { name: /page not found/i })).toBeInTheDocument()
  await waitFor(() => expect(auth.me).toHaveBeenCalledTimes(1))
})
it('[TC-SORT-02] ranks top-rated games by default and most-rated games on request', async () => {
  api.topGames.mockResolvedValue({ games: [celeste], minCount: 3 })
  api.games.mockResolvedValue(page([{ ...celeste, id: 'c'.repeat(24), title: 'Hades', ratingCount: 9 }]))
  visit('/rankings')
  expect(await screen.findByRole('heading', { name: 'Celeste' })).toBeInTheDocument()
  expect(screen.getByText(/at least 3 ratings/i)).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByRole('combobox', { name: /rank games by/i }), 'popular')
  expect(await screen.findByRole('heading', { name: 'Hades' })).toBeInTheDocument()
  expect(lastCall(api.games)).toMatchObject({ sort: 'popular' })
})
it('[TC-FE-APP-22] clears a stale account when session retry reports expiration', async () => {
  auth.me.mockResolvedValueOnce(user).mockRejectedValueOnce(new ApiError('Please sign in.', 401))
  auth.logout.mockRejectedValueOnce(new ApiError('Cannot reach SideQuest.', 0))
  visit('/profile')
  await screen.findByRole('heading', { name: user.displayName })
  await userEvent.click(screen.getByRole('button', { name: /log out/i }))
  await userEvent.click(await screen.findByRole('button', { name: /retry connection/i }))
  expect(await screen.findByRole('heading', { name: /sign in to continue/i })).toBeInTheDocument()
  expect(screen.queryByText(user.email)).not.toBeInTheDocument()
})

it('loads profile fields and saves changes without changing wishlist privacy', async () => {
  auth.me.mockResolvedValue(user)
  let profile = { id: user.id, displayName: user.displayName, bio: 'I like platform games.', wishlistVisibility: 'private' }
  api.myProfile.mockImplementation(async () => ({ user: profile }))
  api.updateProfile.mockImplementation(async changes => {
    profile = { ...profile, ...changes }
    return { user: profile }
  })
  visit('/profile/edit')
  const name = await screen.findByRole('textbox', { name: 'Display name' })
  const bio = screen.getByRole('textbox', { name: 'Bio' })
  expect(name).toHaveValue(user.displayName)
  expect(bio).toHaveValue('I like platform games.')
  await userEvent.clear(name)
  await userEvent.type(name, '  New Player  ')
  await userEvent.clear(bio)
  await userEvent.type(bio, '  Currently playing Celeste.  ')
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(api.updateProfile).toHaveBeenCalledWith({ displayName: 'New Player', bio: 'Currently playing Celeste.' })
  expect(await screen.findByText('Your profile has been saved.')).toBeInTheDocument()
  expect(name).toHaveValue('New Player')
  expect(api.setWishlistVisibility).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('link', { name: 'Back to profile' }))
  expect(await screen.findByRole('heading', { name: 'New Player' })).toBeInTheDocument()
  expect(await screen.findByText('Currently playing Celeste.')).toBeInTheDocument()
  expect(screen.getByText(user.email)).toBeInTheDocument()
})

it('retains a profile draft after a failed save and allows retry', async () => {
  auth.me.mockResolvedValue(user)
  api.updateProfile.mockRejectedValueOnce(new ApiError('Cannot save your profile.', 503))
    .mockResolvedValueOnce({ user: { ...user, bio: '' } })
  visit('/profile/edit')
  const bio = await screen.findByRole('textbox', { name: 'Bio' })
  await userEvent.type(bio, 'My draft')
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot save your profile.')
  expect(bio).toHaveValue('My draft')
  await userEvent.clear(bio)
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(api.updateProfile).toHaveBeenLastCalledWith({ displayName: user.displayName, bio: '' })
  expect(await screen.findByText('Your profile has been saved.')).toBeInTheDocument()
})

it('rejects a blank display name and limits profile field lengths', async () => {
  auth.me.mockResolvedValue(user)
  visit('/profile/edit')
  const name = await screen.findByRole('textbox', { name: 'Display name' })
  expect(name).toHaveAttribute('maxlength', '80')
  expect(screen.getByRole('textbox', { name: 'Bio' })).toHaveAttribute('maxlength', '300')
  await userEvent.clear(name)
  await userEvent.type(name, '   ')
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a display name.')
  expect(api.updateProfile).not.toHaveBeenCalled()
})

it('retries loading profile fields while wishlist controls stay usable', async () => {
  auth.me.mockResolvedValue(user)
  api.myProfile.mockRejectedValueOnce(new ApiError('Cannot load your profile.', 503))
  visit('/profile/edit')
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot load your profile.')
  expect(screen.queryByRole('button', { name: 'Save profile' })).not.toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Wishlist visibility' })).toBeEnabled()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('textbox', { name: 'Display name' })).toHaveValue(user.displayName)
})

it('disables profile fields while saving and shows saved bio when reopening the profile', async () => {
  auth.me.mockResolvedValue(user)
  let finish
  api.updateProfile.mockReturnValue(new Promise(resolve => { finish = resolve }))
  visit('/profile/edit')
  const bio = await screen.findByRole('textbox', { name: 'Bio' })
  await userEvent.type(bio, 'A saved bio')
  await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(screen.getByRole('button', { name: 'Saving profile…' })).toBeDisabled()
  expect(bio).toBeDisabled()
  api.myProfile.mockResolvedValue({ user: { ...user, bio: 'A saved bio' } })
  finish({ user: { ...user, bio: 'A saved bio' } })
  await screen.findByText('Your profile has been saved.')
  await userEvent.click(screen.getByRole('link', { name: 'Back to profile' }))
  expect(await screen.findByText('A saved bio')).toBeInTheDocument()
  expect(api.updateProfile).toHaveBeenCalledTimes(1)
})

it('shows the saved profile name and bio when restoring an existing session', async () => {
  auth.me.mockResolvedValue(user)
  api.myProfile.mockResolvedValue({ user: { ...user, displayName: 'Saved Player', bio: 'Saved in my profile.' } })
  visit('/profile')
  expect(await screen.findByRole('heading', { name: 'Saved Player' })).toBeInTheDocument()
  expect(screen.getByText('Saved in my profile.')).toBeInTheDocument()
  expect(screen.getByText(user.email)).toBeInTheDocument()
})
it.each([
  ['the status check fails', 'reject'],
  ['the account is linked but every Steam data call fails', 'linked'],
])('[TC-STEAM-02] keeps the profile usable when %s', async (_label, connection) => {
  const unavailable = () => Promise.reject(Object.assign(new ApiError('Steam is unavailable right now.', 503, 'STEAM_UNAVAILABLE'), {
    details: { code: 'STEAM_UNAVAILABLE', message: 'Steam is unavailable right now.' },
  }))
  auth.me.mockResolvedValue(user)
  api.myLogs.mockResolvedValue({
    logs: [{ id: 'log-1', status: 'played', rating: 4, text: 'Still great.', updatedAt: '2026-11-01T00:00:00.000Z', game: { id: 'game-1', title: 'Celeste' } }],
    total: 1, page: 1, pages: 1,
  })
  api.steamConnection.mockImplementation(connection === 'linked' ? async () => ({ steamId: '76561198000000001' }) : unavailable)
  api.syncSteam.mockImplementation(unavailable)
  api.steamLibrary.mockImplementation(unavailable)
  api.steamAchievements.mockImplementation(unavailable)
  visit('/profile')
  expect(await screen.findByRole('heading', { name: user.displayName })).toBeInTheDocument()
  expect(await screen.findByRole('link', { name: 'Celeste' })).toHaveAttribute('href', '/games/game-1')
  expect(screen.getByText('Still great.')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Your library' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Edit profile' })).toBeInTheDocument()
  if (connection === 'linked') {
    const library = screen.getByRole('region', { name: 'Steam library' })
    expect(await within(library).findByRole('alert')).toHaveTextContent('Steam is unavailable right now. Try again later.')
    await userEvent.click(screen.getByRole('button', { name: 'Sync library' }))
    await waitFor(() => expect(screen.getAllByText('Steam is unavailable right now. Try again later.')).toHaveLength(2))
  } else {
    expect(await screen.findByText(/Could not check your Steam connection/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sync library' })).toBeNull()
  }
  expect(screen.getByRole('link', { name: 'Celeste' })).toBeInTheDocument()
})
it('[TC-STEAM-03] shows compact Steam achievement progress beside ratings in profile history', async () => {
  const hades = { ...celeste, id: 'b'.repeat(24), title: 'Hades' }
  const tunic = { ...celeste, id: 'c'.repeat(24), title: 'Tunic' }
  auth.me.mockResolvedValue(user)
  api.myLogs.mockResolvedValue({ logs: [
    { id: 'l1', game: celeste, rating: 5, text: '', status: 'played', updatedAt: '2026-10-01T00:00:00.000Z' },
    { id: 'l2', game: hades, rating: 4, text: '', status: 'played', updatedAt: '2026-10-01T00:00:00.000Z' },
    { id: 'l3', game: tunic, rating: null, text: '', status: 'backlog', updatedAt: '2026-10-01T00:00:00.000Z' },
  ], total: 3, page: 1, pages: 1 })
  api.userAchievementsBatch.mockResolvedValue({ achievements: {
    [celeste.id]: { unlocked: 12, total: 40, hasAchievements: true },
    [hades.id]: { unlocked: 0, total: 0, hasAchievements: false },
  } })
  visit('/profile')
  const badge = await screen.findByRole('img', { name: 'Steam achievements: 12 of 40 unlocked' })
  expect(badge).toHaveTextContent('🏆 12/40')
  expect(screen.getAllByRole('img', { name: /Steam achievements/ })).toHaveLength(1)
  expect(api.userAchievementsBatch).toHaveBeenLastCalledWith(user.id, [celeste.id, hades.id, tunic.id], expect.any(AbortSignal))
})
it('[TC-STEAM-03] shows badges on public profiles, marking stale progress', async () => {
  const hades = { ...celeste, id: 'b'.repeat(24), title: 'Hades' }
  api.user.mockResolvedValue({ user: { id: 'u2', displayName: 'Other Player', username: null, avatarUrl: '', bio: '', wishlistVisibility: 'public' } })
  api.userLogs.mockResolvedValue({ logs: [{ id: 'l2', game: hades, rating: 5, text: '', status: 'played', updatedAt: '2026-10-01T00:00:00.000Z' }], total: 1, page: 1, pages: 1 })
  api.userAchievementsBatch.mockResolvedValue({ achievements: { [hades.id]: { unlocked: 3, total: 49, hasAchievements: true, stale: true } } })
  visit('/users/u2')
  expect(await screen.findByRole('img', { name: 'Steam achievements: 3 of 49 unlocked (may be out of date)' })).toBeInTheDocument()
  expect(api.userAchievementsBatch).toHaveBeenCalledWith('u2', [hades.id], expect.any(AbortSignal))
})
it('[TC-STEAM-02] keeps profile history when achievement progress is private or fails', async () => {
  api.user.mockResolvedValue({ user: { id: 'u2', displayName: 'Other Player', username: null, avatarUrl: '', bio: '', wishlistVisibility: 'public' } })
  api.userLogs.mockResolvedValue({ logs: [{ id: 'l2', game: celeste, rating: 5, text: 'Great.', status: 'played', updatedAt: '2026-10-01T00:00:00.000Z' }], total: 1, page: 1, pages: 1 })
  api.userAchievementsBatch.mockRejectedValue(new ApiError("This user's activity is private.", 403, 'ACTIVITY_PRIVATE'))
  visit('/users/u2')
  expect(await screen.findByText('Great.')).toBeInTheDocument()
  await waitFor(() => expect(api.userAchievementsBatch).toHaveBeenCalled())
  expect(screen.queryByRole('img', { name: /Steam achievements/ })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})
it('[TC-STEAM-04] links to the Steam page from the nav only when Steam is linked', async () => {
  auth.me.mockResolvedValue(user)
  api.steamConnection.mockResolvedValue({ steamId: '76561198000000001', personaName: 'Player One', avatarUrl: null, profileUrl: null })
  visit('/')
  const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
  expect(await within(nav).findByRole('link', { name: 'Steam' })).toHaveAttribute('href', '/steam')
})
it('[TC-STEAM-04] hides the Steam nav link when Steam is not linked', async () => {
  auth.me.mockResolvedValue(user)
  visit('/')
  const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
  await within(nav).findByRole('link', { name: 'Profile' })
  await waitFor(() => expect(api.steamConnection).toHaveBeenCalled())
  expect(within(nav).queryByRole('link', { name: 'Steam' })).toBeNull()
})
it('[TC-STEAM-04] sends signed-out visitors from /steam to sign in', async () => {
  visit('/steam')
  expect(await screen.findByRole('heading', { name: /sign in to continue/i })).toBeInTheDocument()
  expect(api.steamLibrary).not.toHaveBeenCalled()
})

it('renders all seven Community Guidelines sections directly for signed-out visitors', async () => {
  visit('/community-guidelines')
  expect(await screen.findByRole('heading', { name: 'Community Guidelines', level: 1 })).toBeInTheDocument()
  const main = within(screen.getByRole('main'))
  expect(main.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual([
    'Respect Other Users',
    'Keep Reviews Relevant',
    'No Spam or Advertising',
    'No Inappropriate Content',
    'Honest Reviews',
    'Fair Developer Moderation',
    'Respect User Privacy',
  ])
  expect(main.getByText(/must not remove reviews simply because/)).toHaveTextContent('low ratings')
  expect(main.getByText(/developer identity is self-declared/i)).toBeInTheDocument()
})

it('navigates to the guidelines from the shared footer', async () => {
  visit('/')
  const footer = within(screen.getByRole('contentinfo'))
  await userEvent.click(footer.getByRole('link', { name: 'Community Guidelines' }))
  expect(await screen.findByRole('heading', { name: 'Community Guidelines' })).toBeInTheDocument()
})

it('links registration to the public guidelines without adding a consent field', async () => {
  visit('/register')
  await screen.findByRole('button', { name: 'Create account' })
  const main = within(screen.getByRole('main'))
  expect(main.queryByRole('checkbox')).not.toBeInTheDocument()
  await userEvent.click(main.getByRole('link', { name: 'Community Guidelines' }))
  expect(await screen.findByRole('heading', { name: 'Community Guidelines' })).toBeInTheDocument()
})

it('shows the imported catalog total independently of the featured games', async () => {
  api.games.mockResolvedValue({ games: [celeste], page: 1, pages: 4, total: 4 })
  api.gameCatalogSummary.mockResolvedValue({ importedTotal: 512 })
  visit('/')
  expect(await screen.findByText('512 games')).toBeInTheDocument()
  expect(screen.getByText('Imported from IGDB')).toBeInTheDocument()
  expect(screen.queryByText('4 games')).not.toBeInTheDocument()
  api.gameCatalogSummary.mockResolvedValue({ importedTotal: 511 })
  fireEvent.focus(window)
  expect(await screen.findByText('511 games')).toBeInTheDocument()
})

it('shows count errors separately and displays zero after a successful retry', async () => {
  api.gameCatalogSummary.mockRejectedValueOnce(new Error('Catalog count unavailable.'))
  visit('/')
  expect(await screen.findByText('Count unavailable')).toBeInTheDocument()
  expect(screen.queryByText('0 games')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Retry catalog count' }))
  expect(await screen.findByText('0 games')).toBeInTheDocument()
})

const igdbCover = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co39vc.jpg'
const withCover = { ...celeste, title: 'Hades', coverUrl: igdbCover, summary: '', ratingCount: 4, reviewCount: 0 }

it.each(['/games', '/rankings', `/games/${celeste.id}`, '/wishlist', '/backlog'])(
  'shows the correct cover and fallback on %s', async path => {
    auth.me.mockResolvedValue(user)
    api.games.mockResolvedValue(page([withCover]))
    api.topGames.mockResolvedValue({ games: [withCover], minCount: 3 })
    api.game.mockResolvedValue({ game: withCover })
    api.myLogs.mockResolvedValue({ logs: [{ game: withCover }], pages: 1 })
    visit(path)
    const cover = await screen.findByRole('img', { name: 'Hades' })
    expect(cover).toHaveAttribute('src', igdbCover)
    expect(cover).toHaveAttribute('loading', path === `/games/${celeste.id}` ? 'eager' : 'lazy')
    fireEvent.error(cover)
    expect(screen.getByRole('img', { name: 'Artwork unavailable for Hades' })).toBeInTheDocument()
  },
)

it('renders artwork in personal and public game history', async () => {
  auth.me.mockResolvedValue(user)
  const logs = [{ id: 'log-1', game: withCover, status: 'played' }]
  api.myLogs.mockResolvedValue({ logs, pages: 1 })
  api.user.mockResolvedValue({ user })
  api.userLogs.mockResolvedValue({ logs, pages: 1 })
  visit('/profile')
  expect(await screen.findByRole('img', { name: 'Hades' })).toHaveAttribute('src', igdbCover)
  await userEvent.click(screen.getByRole('link', { name: 'View your public profile' }))
  expect(await screen.findByRole('img', { name: 'Hades' })).toHaveAttribute('src', igdbCover)
})
