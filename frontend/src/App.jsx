// The SideQuest single-page app: session state, the signed-in user's library, and every
// route. Most pages are defined in this file; larger ones live in ./pages. All data
// comes from the API through ./services/api, and the server enforces every rule (who
// may see or change what), so these components only display and submit.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import './App.css'
import Layout from './components/Layout'
import CommunityGuidelines from './pages/CommunityGuidelines'
import GameCard from './components/GameCard'
import GameCover from './components/GameCover'
import ReviewForm from './components/ReviewForm'
import SteamConnection from './components/SteamConnection'
import { UserGameSteamProgress } from './components/SteamProgress'
import AchievementBadge from './components/AchievementBadge'
import SteamPage from './pages/SteamPage'
import { useUserAchievements } from './services/useUserAchievements'
import { useSteamLinked } from './services/useSteamLinked'
import GoogleSignIn from './components/GoogleSignIn'
import AccountTypeFields from './components/AccountTypeFields'
import AccountTypePrompt from './components/AccountTypePrompt'
import { auth } from './services/auth'
import { api } from './services/api'
import { useApi } from './services/useApi'
import LoadState from './components/LoadState'
import Pager from './components/Pager'
import DeleteAccountSection from './components/DeleteAccount'
import FollowSummary from './components/FollowSummary'
import FollowListPage from './pages/FollowListPage'
import { ActionStatus, AdminPage, DeveloperAccess, DeveloperDashboard, DeveloperModeration, DeveloperPage } from './pages/DeveloperPages'
import { formatDate, ratingLabel, stars } from './utils/games'

// Catalog sort options: [API sort value, menu label]. Must match the server's SORTS.
const SORTS = [
  ['title', 'Title (A–Z)'],
  ['top', 'Highest rated'],
  ['lowest', 'Lowest rated'],
  ['popular', 'Most rated'],
  ['newest', 'Newest'],
]
// Display names for the play statuses stored on a log.
const STATUS_LABELS = { wishlist: 'Wishlist', backlog: 'Backlog', playing: 'Playing', played: 'Played' }
// Games per page on the discovery grid.
const PAGE_SIZE = 24

// Renders its children only for a signed-in user; anyone else is redirected.
// `signedOutTo` is where a signed-out visitor goes instead, e.g. home after deleting their account.
function ProtectedRoute({ isAuthenticated, signedOutTo = '/login', children }) {
  if (!isAuthenticated) {
    return <Navigate to={signedOutTo} replace />
  }

  return children
}

// The signed-in user's wishlist/backlog/playing/played status per game. One
// record holds one status, so adding to the wishlist moves a game off the backlog.
// Returns the status map, the games with a save in flight, a `version` that bumps after
// every change (pages list it as a dependency to reload), and the two updaters.
function useLibrary(isAuthenticated) {
  const [statuses, setStatuses] = useState({})
  const [pending, setPending] = useState({})
  const [version, setVersion] = useState(0)
  // Reload every status (50 per request) whenever the user signs in or out.
  useEffect(() => {
    // Clear at once so a signed-out view never shows the previous user's statuses.
    // (oxlint flags setState in an effect; here it is deliberate.)
    setStatuses({})
    if (!isAuthenticated) return undefined
    const controller = new AbortController()
    async function loadAll() {
      const next = {}
      for (let page = 1, pages = 1; page <= pages; page += 1) {
        const result = await api.myLogs({ page, limit: 50 }, controller.signal)
        for (const log of result.logs) if (log.status) next[log.game.id] = log.status
        pages = result.pages
      }
      if (!controller.signal.aborted) setStatuses(next)
    }
    loadAll().catch(() => {})
    return () => controller.abort()
  }, [isAuthenticated])
  // Saves a game's status (null removes it) and updates the map from the server's reply.
  const setStatus = useCallback(async (gameId, status) => {
    setPending(previous => ({ ...previous, [gameId]: true }))
    try {
      const { log } = await api.saveLog(gameId, { status })
      setStatuses(previous => {
        const next = { ...previous }
        if (log?.status) next[gameId] = log.status
        else delete next[gameId]
        return next
      })
      setVersion(value => value + 1)
    } finally {
      setPending(previous => { const next = { ...previous }; delete next[gameId]; return next })
    }
  }, [])
  // Drops a game's status locally after its whole log was deleted elsewhere.
  const clearLocalStatus = useCallback(gameId => {
    setStatuses(previous => { const next = { ...previous }; delete next[gameId]; return next })
    setVersion(value => value + 1)
  }, [])
  return { statuses, pending, version, setStatus, clearLocalStatus }
}

// What a followed player did, e.g. "reviewed", for one feed entry.
function feedAction(entry) {
  if (entry.text) return 'reviewed'
  if (entry.rating) return 'rated'
  return entry.status === 'playing' ? 'is playing' : 'played'
}

// Recent activity from followed players (#91), for signed-in users.
function ActivityFeed() {
  const [page, setPage] = useState(1)
  const feed = useApi(signal => api.feed({ page, limit: 10 }, signal), [page])
  return (
    <section className="content-section" aria-labelledby="feed-heading">
      <div className="section-header-inline">
        <h2 id="feed-heading">From players you follow</h2>
      </div>
      <div className="card-panel">
        <LoadState loading={feed.loading && !feed.data} error={feed.error} onRetry={feed.reload}>
          {feed.data?.entries.length ? (
            <div className="review-list">
              {feed.data.entries.map(entry => (
                <article key={entry.id} className="review-item feed-item">
                  <div className="review-header">
                    <div>
                      <p className="feed-line">
                        <Link to={`/users/${entry.user.id}`}><strong>{entry.user.displayName}</strong></Link>
                        {` ${feedAction(entry)} `}
                        <Link to={`/games/${entry.game.id}`}><strong>{entry.game.title}</strong></Link>
                      </p>
                      {entry.rating && <p role="img" aria-label={`${entry.rating} out of 5 stars`}>{stars(entry.rating)}</p>}
                    </div>
                    <span className="review-title">{formatDate(entry.updatedAt)}</span>
                  </div>
                  {entry.text && <p>{entry.text}</p>}
                </article>
              ))}
            </div>
          ) : (
            <p className="subtle-text">{feed.data?.followingCount
              ? 'No recent activity from players you follow.'
              : 'Nothing here yet. Follow players from their profiles to see their ratings and reviews here.'}</p>
          )}
          <Pager page={page} pages={feed.data?.pages} onPage={setPage} />
        </LoadState>
      </div>
    </section>
  )
}

// Home page (/): intro, live catalog highlights (top rated, most rated, how many games
// were imported), the activity feed for signed-in users, and a few featured games.
function LandingPage({ isAuthenticated, wishlistProps }) {
  const { data: catalog, error: catalogError, loading: loadingCatalog, reload: reloadCatalog } =
    useApi(api.gameCatalogSummary, [])
  // Refresh the imported-games count when the tab regains focus, e.g. after an import.
  useEffect(() => {
    window.addEventListener('focus', reloadCatalog)
    return () => window.removeEventListener('focus', reloadCatalog)
  }, [reloadCatalog])
  const top = useApi(signal => api.topGames(3, signal), [])
  const popular = useApi(signal => api.games({ sort: 'popular', limit: 3 }, signal), [])
  const topGame = top.data?.games[0]
  const mostRated = popular.data?.games[0]
  const highlights = [
    { label: 'Top Rated', value: topGame?.title ?? 'Not enough ratings yet',
      meta: topGame ? ratingLabel(topGame) : `Games need ${top.data?.minCount ?? 3}+ ratings to rank` },
    { label: 'Most Rated', value: mostRated?.ratingCount ? mostRated.title : 'No ratings yet',
      meta: mostRated?.ratingCount ? ratingLabel(mostRated) : 'Be the first to rate a game' },
  ]
  const featured = top.data?.games.length ? top.data.games : popular.data?.games ?? []

  return (
    <>
      <section className="hero-section">
        <div className="hero-copy">
          <p className="eyebrow hero-eyebrow">A way to discover and share games with friends</p>
          <h1>Rate, review, and track every game you play.</h1>
          <p className="lead">
            SideQuest brings your ratings, reviews, wishlists, and backlog together in one place.
          </p>
          <Link to="/games" className="primary-button">Discover games</Link>
        </div>

        <div className="hero-spotlight">
          <div className="stat-block">
            <strong>Discover</strong>
            <span>Find your next favorite game.</span>
          </div>
          <div className="stat-block accent">
            <strong>Share</strong>
            <span>Share your game reviews and public wishlist with friends.</span>
          </div>
        </div>
      </section>

      <section className="feature-grid">
        <div className="feature-card">
          <h3>Rate &amp; Review</h3>
          <p>Share feedback and read the community perspective before you dive into a new title.</p>
        </div>
        <div className="feature-card">
          <h3>Track Your Games</h3>
          <p>Keep a personal record of everything you have played, plus your wishlist and backlog.</p>
        </div>
        <div className="feature-card">
          <h3>Share with Friends</h3>
          <p>Make your wishlist public so friends always know what to gift or play next.</p>
        </div>
      </section>

      <section className="community-grid">
        {highlights.map((item) => (
          <div className="community-panel card-panel" key={item.label}>
            <p className="eyebrow">{item.label}</p>
            <strong>{item.value}</strong>
            <span>{item.meta}</span>
          </div>
        ))}
        <div className="community-panel card-panel">
          <p className="eyebrow">Imported from IGDB</p>
          {catalogError ? <>
            <strong>Count unavailable</strong>
            <button type="button" className="secondary-button" onClick={reloadCatalog}>Retry catalog count</button>
          </> : loadingCatalog && !catalog ? <strong role="status">Loading catalog count…</strong>
            : <strong>{catalog.importedTotal.toLocaleString()} {catalog.importedTotal === 1 ? 'game' : 'games'}</strong>}
        </div>
      </section>

      {isAuthenticated && <ActivityFeed />}

      <section className="content-section">
        <div className="section-header-inline">
          <h2>{top.data?.games.length ? 'Top Rated Games' : 'Popular Games'}</h2>
          <Link to="/rankings" className="text-link">See all rankings</Link>
        </div>

        <LoadState loading={top.loading || popular.loading} error={top.error || popular.error} onRetry={() => { top.reload(); popular.reload() }}>
          <div className="game-grid compact-grid">
            {featured.map((game) => <GameCard key={game.id} game={game} {...wishlistProps(game.id)} />)}
          </div>
        </LoadState>
      </section>
    </>
  )
}

// Sign-in (/login) and registration (/register) with a password or Google. The form
// checks the same rules as the server first so mistakes are reported without a request.
function LoginPage({ isAuthenticated, onLogin, onPasswordLogin, onRegister, busy, registering = false }) {
  const [error, setError] = useState('')
  const [developer, setDeveloper] = useState(false)
  const googleConfigured = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID || import.meta.env.SIDEQUEST_GOOGLE_CLIENT_ID)
  if (isAuthenticated) return <Navigate to="/profile" replace />
  // Google returned a credential: exchange it for a session.
  async function signIn(credential) {
    setError('')
    try { await onLogin(credential) } catch (error) { setError(error.message) }
  }
  // Password form: validate, then register or log in.
  async function submit(event) {
    event.preventDefault()
    setError('')
    const data = Object.fromEntries(new FormData(event.currentTarget))
    if (registering) {
      if (!/^[A-Za-z0-9_]{3,30}$/.test(data.username.trim())) {
        setError('Use a username of 3–30 letters, numbers, or underscores.'); return
      }
      if (data.email.trim().length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(data.email.trim())) {
        setError('Enter a valid email address.'); return
      }
      if ([...data.password].length < 15 || [...data.password].length > 128) {
        setError('Use a password of 15–128 characters.'); return
      }
      if (data.password !== data.confirmPassword) {
        setError('Passwords do not match.'); return
      }
    } else if (!data.identifier.trim() || !data.password) {
      setError('Enter your username or email and password.'); return
    }
    try {
      if (registering) {
        if (developer && !data.developerCertification) {
          setError('Confirm the developer certification to continue.')
          return
        }
        await onRegister({
          username: data.username.trim(), email: data.email.trim(), password: data.password,
          ...(developer && { role: 'developer', developerCertification: true }),
        })
      }
      else await onPasswordLogin({ identifier: data.identifier.trim(), password: data.password })
    } catch (error) { setError(error.message) }
  }
  return <section className="auth-page"><div className="auth-card">
    <p className="eyebrow">{registering ? 'Create account' : 'Welcome back'}</p>
    <h1>{registering ? 'Welcome to SideQuest' : 'Sign in to continue'}</h1>
    <p className="subtle-text">{registering ? (googleConfigured ? 'Create your account with a username, email, and password, or continue with Google.' : 'Create your SideQuest account.') : (googleConfigured ? 'Use your username or email and password, or continue with Google.' : 'Sign in with your SideQuest username or email and password.')}</p>
    <GoogleSignIn onCredential={signIn} busy={busy} />
    <p className="auth-divider">Or use your SideQuest account</p>
    <form key={registering ? 'register' : 'login'} className="stack-form" onSubmit={submit} noValidate>
      <fieldset disabled={busy}>
        {registering ? <>
          <label>Username<input name="username" autoComplete="username" required maxLength={30} /></label>
          <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
        </> : <label>Username or email<input name="identifier" autoComplete="username" required maxLength={254} /></label>}
        <label>Password<input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} required aria-describedby={registering ? 'password-help' : undefined} /></label>
        {registering && <>
          <label>Confirm password<input name="confirmPassword" type="password" autoComplete="new-password" required /></label>
          <p id="password-help" className="subtle-text">Password must contain at least 15 characters.</p>
        </>}
        {registering && <AccountTypeFields developer={developer} onChange={value => { setDeveloper(value); setError('') }} />}
        <button className="primary-button" type="submit">{busy ? 'Please wait…' : registering ? 'Create account' : 'Log in'}</button>
      </fieldset>
    </form>
    {registering && <p className="subtle-text">Read the <Link className="text-link" to="/community-guidelines">Community Guidelines</Link>.</p>}
    {googleConfigured && <p className="subtle-text">Your first successful Google sign-in creates a separate SideQuest account.</p>}
    {error && <p role="alert">{error}</p>}
    <p className="auth-switch">{registering ? <>Already have an account? <Link to="/login">Log in here</Link></> : <>Need an account? <Link to="/register">Sign up now</Link></>}</p>
  </div></section>
}

// Catalog browser (/games): title search, genre and platform filters, sorting and paging.
function GameDiscoveryPage({ wishlistProps }) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('title')
  const [genre, setGenre] = useState('')
  const [platform, setPlatform] = useState('')
  const [page, setPage] = useState(1)
  // Debounce typing: search 300 ms after the last keystroke, not on every key.
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1) }, 300)
    return () => clearTimeout(timer)
  }, [search])
  const filters = useApi(signal => api.gameFilters(signal), [])
  const results = useApi(signal => api.games({ q: query, genre, platform, sort, page, limit: PAGE_SIZE }, signal),
    [query, genre, platform, sort, page])
  // A <select> handler that sets one filter and goes back to page 1.
  const setFilterAndResetPage = setter => event => { setter(event.target.value); setPage(1) }
  function reset() {
    setSearch(''); setQuery(''); setGenre(''); setPlatform(''); setSort('title'); setPage(1)
  }

  return (
    <section className="content-section">
      <div className="section-header-inline">
        <h1>Game Discovery</h1>
        <p className="subtle-text">Search, sort, and discover your next favorite.</p>
      </div>

      <div className="filter-panel">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search games"
          aria-label="Search games"
          maxLength={100}
        />

        <select value={genre} onChange={setFilterAndResetPage(setGenre)} aria-label="Filter by genre">
          <option value="">All genres</option>
          {filters.data?.genres.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
        </select>

        <select value={platform} onChange={setFilterAndResetPage(setPlatform)} aria-label="Filter by platform">
          <option value="">All platforms</option>
          {filters.data?.platforms.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
        </select>

        <select value={sort} onChange={setFilterAndResetPage(setSort)} aria-label="Sort games">
          {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>

      <div className="inline-actions">
        <button type="button" className="secondary-button" onClick={reset}>Reset filters</button>
        {results.data && <p role="status" className="subtle-text">{results.data.total} {results.data.total === 1 ? 'game' : 'games'} found</p>}
      </div>
      <LoadState loading={results.loading && !results.data} error={results.error} onRetry={results.reload}>
        <div className="game-grid discovery-grid">
          {results.data?.games.length ? (
            results.data.games.map((game) => <GameCard key={game.id} game={game} {...wishlistProps(game.id)} />)
          ) : (
            <div className="empty-state card-panel">
              <h3>No games match those filters.</h3>
              <p>Try a different search, or reset the filters.</p>
            </div>
          )}
        </div>
        <Pager page={page} pages={results.data?.pages} onPage={setPage} />
      </LoadState>
    </section>
  )
}

// Route wrapper for /games/:gameId. Keying by id remounts GameDetails when the URL moves
// to another game, so no state (review page, messages) carries over.
function GameDetailsPage(props) {
  const { gameId } = useParams()
  return <GameDetails key={gameId} gameId={gameId} {...props} />
}

// One game's page: details and rating, the user's own status buttons and review form,
// community reviews (10 per page), and moderation tools for the game's developers.
function GameDetails({ gameId, isAuthenticated, userId, developerGames, library, onError }) {
  const [reviewPage, setReviewPage] = useState(1)
  const [moderationResult, setModerationResult] = useState(null)
  const game = useApi(signal => api.game(gameId, signal), [gameId])
  const reviews = useApi(signal => api.reviews(gameId, { page: reviewPage, limit: 10 }, signal), [gameId, reviewPage])
  // The signed-in user's own log for this game; reloads when their library changes.
  const ownLogRequest = useApi(signal => (isAuthenticated ? api.myLog(gameId, signal) : Promise.resolve({ log: null })),
    [gameId, isAuthenticated, library.version])

  if (game.error?.status === 404 || game.error?.status === 400) {
    return <section className="content-section empty-state card-panel"><h1>Game not found</h1>
      <p>That game isn&apos;t in the catalog.</p><Link className="text-link" to="/games">Browse games</Link></section>
  }
  if (!game.data) return <section className="content-section"><LoadState loading={game.loading} error={game.error} onRetry={game.reload} /></section>

  const details = game.data.game
  const canModerate = !developerGames?.loading && developerGames?.data?.games.some(item => item.id === gameId) === true
  // After any review change, reload the rating, the review list and the user's own log.
  const refreshReviews = () => { game.reload(); reviews.reload(); ownLogRequest.reload() }
  const status = library.statuses[gameId]
  const myLog = ownLogRequest.data?.log
  const busy = Boolean(library.pending[gameId])
  // Status buttons toggle: choosing the current status again removes it.
  async function setStatus(next) {
    try { await library.setStatus(gameId, status === next ? null : next) } catch (error) { onError(error.message) }
  }
  async function saveReview(review) {
    await api.saveLog(gameId, review)
    refreshReviews()
  }
  // Deletes the user's whole log for this game (rating, review and status).
  async function deleteReview() {
    try {
      await api.deleteLog(myLog.id)
      library.clearLocalStatus(gameId)
      refreshReviews()
    } catch (error) { onError(error.message) }
  }

  return (
    <section className="content-section">
      <div className="game-detail-hero card-panel">
        <GameCover src={details.coverUrl} title={details.title} className="detail-cover" loading="eager" />
        <div className="detail-copy">
          <p className="eyebrow">{details.genres.join(' · ')}</p>
          <h1>{details.title}</h1>
          <p className="detail-meta">
            {[details.releaseDate && formatDate(details.releaseDate, 'UTC'), `${details.reviewCount} written ${details.reviewCount === 1 ? 'review' : 'reviews'}`].filter(Boolean).join(' · ')}
          </p>
          <p className="lead small">{details.summary}</p>
          {isAuthenticated ? (
            <div className="inline-actions game-actions">
              <button type="button" className="primary-button" disabled={busy} aria-pressed={status === 'wishlist'} onClick={() => setStatus('wishlist')}>
                {status === 'wishlist' ? 'Remove from wishlist' : 'Add to wishlist'}
              </button>
              <button type="button" className="secondary-button" disabled={busy} aria-pressed={status === 'backlog'} onClick={() => setStatus('backlog')}>
                {status === 'backlog' ? 'Remove from backlog' : 'Add to backlog'}
              </button>
              <label className="subtle-text game-status">Status
                <select aria-label="Play status" value={status ?? ''} disabled={busy}
                  onChange={event => library.setStatus(gameId, event.target.value || null).catch(error => onError(error.message))}>
                  <option value="">None</option>
                  {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
          ) : <p className="subtle-text"><Link to="/login">Log in</Link> to rate this game or add it to your lists.</p>}
          {developerGames && <DeveloperAccess gameId={gameId} title={details.title} onClaim={developerGames.reload} />}
        </div>
      </div>

      <div className="two-column-layout">
        <div className="card-panel">
          <h2>Community rating</h2>
          <div className="rating-summary">
            <strong>{details.ratingCount ? details.ratingAvg.toFixed(1) : '—'}</strong>
            <span>{details.ratingCount ? `Based on ${details.ratingCount} community ${details.ratingCount === 1 ? 'rating' : 'ratings'}` : 'No ratings yet'}</span>
          </div>
          <div className="tag-list">
            {details.platforms.map((tag) => <span key={tag} className="tag">{tag}</span>)}
          </div>
        </div>
      </div>

      {isAuthenticated && (
        <div className="card-panel review-panel">
          <h2>{myLog?.removed ? 'Your review' : myLog?.rating || myLog?.text ? 'Update your review' : 'Rate and review'}</h2>
          {(myLog?.rating || myLog?.text) && (
            <div className="review-item">
              <p>Your rating: {myLog.rating ? stars(myLog.rating) : 'none'}</p>
              {myLog.text && <p>{myLog.text}</p>}
              <RemovedReviewNotice removed={myLog.removed} />
              <button type="button" className="secondary-button" onClick={deleteReview}>Delete my review</button>
            </div>
          )}
          {/* Steam progress beside the user's rating (#51, #52). Optional: any failure just hides it. */}
          <UserGameSteamProgress userId={userId} gameId={gameId} />
          {!myLog?.removed && <ReviewForm available onSubmit={saveReview} />}
        </div>
      )}

      <div className="card-panel">
        <h2>Recent reviews</h2>
        <ActionStatus message={moderationResult} />
        <LoadState loading={reviews.loading && !reviews.data} error={reviews.error} onRetry={reviews.reload}>
          <div className="review-list">
            {reviews.data?.reviews.length ? (
              reviews.data.reviews.map((review) => (
                <article key={review.id} className="review-item">
                  <div className="review-header">
                    <div>
                      {review.user ? <Link to={`/users/${review.user.id}`}><strong>{review.user.displayName}</strong></Link> : <strong>Former player</strong>}
                      <p role="img" aria-label={review.rating ? `${review.rating} out of 5 stars` : 'No rating'}>{stars(review.rating)}</p>
                    </div>
                    <span className="review-title">{formatDate(review.createdAt)}</span>
                  </div>
                  {review.text && <p>{review.text}</p>}
                  {canModerate && <DeveloperModeration review={review} onRemoved={() => {
                    setModerationResult({ text: 'Review removed.' })
                    refreshReviews()
                  }} />}
                </article>
              ))
            ) : (
              <p className="subtle-text">No reviews yet — be the first to share your thoughts.</p>
            )}
          </div>
          <Pager page={reviewPage} pages={reviews.data?.pages} onPage={setReviewPage} />
        </LoadState>
      </div>
    </section>
  )
}

// Rankings (/rankings): the top 50 by average rating (only games above the server's
// minimum rating count) or by number of ratings.
function RankingsPage({ wishlistProps }) {
  const [sort, setSort] = useState('rating')
  const ranking = useApi(signal => (sort === 'rating'
    ? api.topGames(50, signal)
    : api.games({ sort: 'popular', limit: 50 }, signal).then(result => ({ games: result.games.filter(game => game.ratingCount > 0) }))),
  [sort])
  const games = ranking.data?.games ?? []

  return (
    <section className="content-section">
      <div className="section-header-inline">
        <h1>Rankings</h1>
        <p className="subtle-text">Top-rated games across the community.</p>
      </div>

      <label>Rank games by <select aria-label="Rank games by" value={sort} onChange={event => setSort(event.target.value)}><option value="rating">Top rated</option><option value="popular">Most rated</option></select></label>
      {sort === 'rating' && ranking.data && <p className="subtle-text">Only games with at least {ranking.data.minCount} ratings are ranked.</p>}
      <LoadState loading={ranking.loading} error={ranking.error} onRetry={ranking.reload}>
        {games.length === 0 && <div className="empty-state card-panel"><h3>No ranked games yet</h3><p>Rate a few games to get the rankings started.</p></div>}
        <div className="rankings-list">
          {games.map((game, index) => (
            <div className="ranking-row card-panel" key={game.id}>
              <div className="rank-number">#{index + 1}</div>
              <GameCover src={game.coverUrl} title={game.title} className="ranking-cover" />
              <div className="ranking-copy">
                <h3>{game.title}</h3>
                <p>{game.genres.slice(0, 2).join(' · ')}</p>
              </div>
              <div className="ranking-score">
                <strong>{game.ratingAvg.toFixed(1)}</strong>
                <span>{game.ratingCount} {game.ratingCount === 1 ? 'rating' : 'ratings'}</span>
              </div>
              {wishlistProps(game.id).onToggleWishlist && <GameCardWishlist game={game} {...wishlistProps(game.id)} />}
              <Link to={`/games/${game.id}`} className="text-link">Open</Link>
            </div>
          ))}
        </div>
      </LoadState>
    </section>
  )
}

// Compact add/remove-from-wishlist toggle used on ranking rows.
function GameCardWishlist({ game, isWishlisted, onToggleWishlist, busy }) {
  return <button type="button" disabled={busy} aria-pressed={isWishlisted} aria-label={`${isWishlisted ? 'Remove' : 'Add'} ${game.title} ${isWishlisted ? 'from' : 'to'} wishlist`}
    className={`mini-button ${isWishlisted ? 'active' : ''}`} onClick={() => onToggleWishlist(game.id)}>
    {isWishlisted ? 'Wishlisted' : '+ Wishlist'}
  </button>
}

// Tells a review's author that a developer removed it, and why. Renders nothing otherwise.
function RemovedReviewNotice({ removed }) {
  if (!removed) return null
  return <p role="status" className="removed-note">
    A developer removed this review, so only you can see it and it no longer counts toward the rating.
    {removed.reason && <> Reason: {removed.reason}</>}
  </p>
}

// `userId` owns the logs; their Steam achievement progress shows beside each rating (#53).
// A list of logs (game, stars, status, date, review text) for profile history.
function HistoryList({ userId, logs, emptyText, showRemovalNotes = false }) {
  const achievementProgress = useUserAchievements(userId, logs.map(log => log.game.id))
  if (!logs.length) return <p className="subtle-text">{emptyText}</p>
  return <div className="review-list">
    {logs.map(log => (
      <article key={log.id} className="review-item">
        <div className="review-header">
          <div className="profile-game">
            <GameCover src={log.game.coverUrl} title={log.game.title} className="profile-cover" />
            <div>
              <Link to={`/games/${log.game.id}`}><strong>{log.game.title}</strong></Link>
              {log.rating && <p role="img" aria-label={`${log.rating} out of 5 stars`}>{stars(log.rating)}</p>}
              <AchievementBadge progress={achievementProgress[log.game.id]} />
            </div>
          </div>
          <span className="review-title">{[STATUS_LABELS[log.status], formatDate(log.updatedAt)].filter(Boolean).join(' · ')}</span>
        </div>
        {log.text && <p>{log.text}</p>}
        {showRemovalNotes && <RemovedReviewNotice removed={log.removed} />}
      </article>
    ))}
  </div>
}

// The signed-in user's own profile (/profile): bio, follow counts, list counts, rating
// history, the developer dashboard (developers only) and the Steam connection.
function ProfilePage({ user, library, developerGames }) {
  const profile = useApi(signal => api.myProfile(signal), [user.id])
  // Use the freshly loaded profile once it belongs to this user; until then, the session's copy.
  const person = profile.data?.user.id === user.id ? profile.data.user : user
  const history = useApi(signal => api.myLogs({ limit: 50 }, signal), [library.version])
  const follows = useApi(signal => api.user(user.id, signal), [user.id])
  // How many games have each status, e.g. { wishlist: 3, played: 10 }.
  const counts = Object.values(library.statuses).reduce((total, status) => ({ ...total, [status]: (total[status] ?? 0) + 1 }), {})
  return <section className="content-section">
    <div className="profile-header card-panel"><div><p className="eyebrow">Profile</p>
      <h1>{person.displayName}</h1><p>{user.email}</p>
      <LoadState loading={profile.loading} error={profile.error} onRetry={profile.reload}>
        {person.bio && <p>{person.bio}</p>}
      </LoadState>
      {follows.data && <FollowSummary key={follows.data.user.id} person={follows.data.user} isSelf />}
      <p className="subtle-text"><Link to={`/users/${user.id}`}>View your public profile</Link></p></div>
      <Link to="/profile/edit" className="secondary-button">Edit profile</Link>
    </div>
    <div className="list-grid">
      {developerGames && <DeveloperDashboard games={developerGames} />}
      <div className="card-panel"><h2>Your library</h2>
        <p><Link to="/wishlist">Wishlist</Link>: {counts.wishlist ?? 0} · <Link to="/backlog">Backlog</Link>: {counts.backlog ?? 0}</p>
        <p>Playing: {counts.playing ?? 0} · Played: {counts.played ?? 0}</p>
      </div>
      <div className="card-panel"><h2>Played games and rating history</h2>
        <LoadState loading={history.loading && !history.data} error={history.error} onRetry={history.reload}>
          <HistoryList userId={user.id} logs={history.data?.logs ?? []} emptyText="Rate a game or add one to your lists and it will show up here." showRemovalNotes />
        </LoadState>
      </div>
      <SteamConnection />
    </div>
  </section>
}

// Privacy choices: [API value, menu label]. Same three levels for activity and wishlist.
const VISIBILITY_OPTIONS = [
  ['public', 'Public (anyone)'],
  ['followers', 'Followers (people who follow you)'],
  ['private', 'Private (only you)'],
]

// Display name and bio (#36), who can see the profile's activity and wishlist
// (PBI-29, PBI-31), and account deletion (#92).
function EditProfilePage({ user, onProfileSaved, onAccountDeleted }) {
  const profile = useApi(signal => api.myProfile(signal), [])
  const [changes, setChanges] = useState({})
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileMessage, setProfileMessage] = useState(null)
  const displayName = changes.displayName ?? profile.data?.user.displayName ?? ''
  const bio = changes.bio ?? profile.data?.user.bio ?? ''
  async function saveProfile(event) {
    event.preventDefault()
    if (profileSaving) return
    if (!displayName.trim()) {
      setProfileMessage({ role: 'alert', text: 'Enter a display name.' })
      return
    }
    setProfileSaving(true)
    setProfileMessage(null)
    try {
      const result = await api.updateProfile({ displayName: displayName.trim(), bio: bio.trim() })
      setChanges({ displayName: result.user.displayName, bio: result.user.bio })
      onProfileSaved(result.user)
      setProfileMessage({ role: 'status', text: 'Your profile has been saved.' })
    } catch (error) {
      setProfileMessage({ role: 'alert', text: error.message })
    } finally {
      setProfileSaving(false)
    }
  }

  // --- Privacy settings form ---
  const settings = useApi(signal => Promise.all([api.activityVisibility(signal), api.wishlistVisibility(signal)])
    .then(([activity, wishlist]) => ({ ...activity, ...wishlist })), [])
  const [savedSettings, setSavedSettings] = useState(null)
  const [draft, setDraft] = useState({})
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)
  // What the server has now: the loaded settings, overridden by anything saved since.
  const serverSettings = { ...settings.data, ...savedSettings }
  // The value a menu shows: the unsaved choice if any, else the server's.
  const shownSetting = field => draft[field] ?? serverSettings[field] ?? ''
  function updateDraft(field) {
    return event => { setDraft(previous => ({ ...previous, [field]: event.target.value })); setMessage(null) }
  }
  async function savePrivacy(event) {
    event.preventDefault()
    setSaving(true); setMessage(null)
    try {
      const next = { ...serverSettings }
      // Save only what changed, one setting at a time, so a failure keeps the others.
      if (shownSetting('activityVisibility') !== serverSettings.activityVisibility) {
        Object.assign(next, await api.setActivityVisibility(shownSetting('activityVisibility')))
        setSavedSettings({ ...next })
      }
      if (shownSetting('wishlistVisibility') !== serverSettings.wishlistVisibility) {
        Object.assign(next, await api.setWishlistVisibility(shownSetting('wishlistVisibility')))
        setSavedSettings({ ...next })
      }
      setDraft({})
      setMessage({ role: 'status', text: 'Privacy settings saved.' })
    } catch (error) {
      setMessage({ role: 'alert', text: error.message })
    } finally { setSaving(false) }
  }
  const options = VISIBILITY_OPTIONS.map(([option, label]) => <option key={option} value={option}>{label}</option>)
  return <section className="content-section card-panel form-panel"><h1>Edit profile</h1>
    <LoadState loading={profile.loading} error={profile.error} onRetry={profile.reload}>
      <form className="stack-form" onSubmit={saveProfile}><fieldset disabled={profileSaving}>
        <label>Display name<input required maxLength={80} value={displayName} onChange={event => {
          setChanges(previous => ({ ...previous, displayName: event.target.value }))
          setProfileMessage(null)
        }} /></label>
        <label>Bio<textarea aria-label="Bio" rows={4} maxLength={300} value={bio} onChange={event => {
          setChanges(previous => ({ ...previous, bio: event.target.value }))
          setProfileMessage(null)
        }} /></label>
        <p className="subtle-text">{bio.length}/300 characters</p>
        <button className="primary-button" type="submit">{profileSaving ? 'Saving profile…' : 'Save profile'}</button>
      </fieldset></form>
      {profileMessage && <p role={profileMessage.role}>{profileMessage.text}</p>}
    </LoadState>
    <LoadState loading={settings.loading} error={settings.error} onRetry={settings.reload}>
      <form className="stack-form" onSubmit={savePrivacy}><fieldset disabled={saving}>
        <legend className="form-legend">Privacy</legend>
        <label>Activity visibility
          <select value={shownSetting('activityVisibility')} onChange={updateDraft('activityVisibility')} aria-describedby="activity-help">{options}</select>
        </label>
        <p id="activity-help" className="subtle-text field-help">Your ratings, reviews, and played games on your profile and in your followers&apos; feeds. Reviews always appear on game pages and count toward game ratings.</p>
        <label>Wishlist visibility
          <select value={shownSetting('wishlistVisibility')} onChange={updateDraft('wishlistVisibility')}>{options}</select>
        </label>
        <button className="primary-button" type="submit">{saving ? 'Saving…' : 'Save changes'}</button>
      </fieldset></form>
      {message && <p role={message.role}>{message.text}</p>}
    </LoadState>
    <DeleteAccountSection user={user} onDeleted={onAccountDeleted} />
    <p className="back-link"><Link to="/profile">Back to profile</Link></p>
  </section>
}

// The user's wishlist (/wishlist) or backlog (/backlog): one page shared by both, with
// a remove button on each game.
function LibraryPage({ status, title, subtitle, emptyText, library, onError }) {
  const list = useApi(signal => api.myLogs({ status, limit: 50 }, signal), [status, library.version])
  async function remove(gameId) {
    try { await library.setStatus(gameId, null) } catch (error) { onError(error.message) }
  }
  return (
    <section className="content-section">
      <div className="section-header-inline">
        <h1>{title}</h1>
        <p className="subtle-text">{subtitle}</p>
      </div>
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload}>
        {list.data?.logs.length ? (
          <div className="game-grid">
            {list.data.logs.map(({ game }) => (
              <article key={game.id} className="game-card backlog-card">
                <GameCover src={game.coverUrl} title={game.title} />
                <div className="game-card-body">
                  <h3>{game.title}</h3>
                  <p>{game.genres.slice(0, 2).join(' · ')}</p>
                  <Link to={`/games/${game.id}`} className="text-link">View details</Link>
                  <button type="button" className="secondary-button" disabled={Boolean(library.pending[game.id])} onClick={() => remove(game.id)}>
                    Remove from {STATUS_LABELS[status].toLowerCase()}
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-state card-panel">
            <h3>Your {STATUS_LABELS[status].toLowerCase()} is empty</h3>
            <p>{emptyText} <Link to="/games">Browse games</Link></p>
          </div>
        )}
      </LoadState>
    </section>
  )
}

// Another player's public profile (/users/:userId): bio, follow button, wishlist and
// history. Sections the owner keeps private show why instead of an error (403s).
function UserProfilePage({ isAuthenticated, viewerId }) {
  const { userId } = useParams()
  const profile = useApi(signal => api.user(userId, signal), [userId])
  const history = useApi(signal => api.userLogs(userId, { limit: 50 }, signal), [userId])
  const wishlist = useApi(signal => api.userWishlist(userId, { limit: 50 }, signal), [userId])
  if (profile.error?.status === 404 || profile.error?.status === 400) {
    return <section className="content-section empty-state card-panel"><h1>Player not found</h1>
      <p>That profile doesn&apos;t exist.</p><Link className="text-link" to="/games">Browse games</Link></section>
  }
  if (!profile.data) return <section className="content-section"><LoadState loading={profile.loading} error={profile.error} onRetry={profile.reload} /></section>
  const person = profile.data.user
  return <section className="content-section">
    <div className="profile-header card-panel"><div><p className="eyebrow">Player</p>
      <h1>{person.displayName}</h1>{person.username && <p>@{person.username}</p>}{person.bio && <p>{person.bio}</p>}
      <FollowSummary key={person.id} person={person} isAuthenticated={isAuthenticated} isSelf={viewerId === person.id} /></div></div>
    <div className="list-grid">
      <div className="card-panel"><h2>Wishlist</h2>
        {wishlist.error?.code === 'WISHLIST_PRIVATE'
          ? <p role="status" className="subtle-text">{person.wishlistVisibility === 'followers' ? 'Only followers can see this wishlist.' : 'This wishlist is private.'}</p>
          : <LoadState loading={wishlist.loading} error={wishlist.error} onRetry={wishlist.reload}>
            {wishlist.data?.logs.length
              ? <ul>{wishlist.data.logs.map(({ game }) => <li key={game.id}>
                <div className="profile-game">
                  <GameCover src={game.coverUrl} title={game.title} className="profile-cover" />
                  <Link to={`/games/${game.id}`}>{game.title}</Link>
                </div>
              </li>)}</ul>
              : <p className="subtle-text">Nothing on this wishlist yet.</p>}
          </LoadState>}
      </div>
      <div className="card-panel"><h2>Played games and ratings</h2>
        {history.error?.code === 'ACTIVITY_PRIVATE'
          ? <p role="status" className="subtle-text">{person.activityVisibility === 'followers' ? "Only followers can see this player's activity." : "This player's activity is private."}</p>
          : <LoadState loading={history.loading} error={history.error} onRetry={history.reload}>
            <HistoryList userId={userId} logs={history.data?.logs ?? []} emptyText="No public activity yet." />
          </LoadState>}
      </div>
    </div>
  </section>
}

// Shown for any unknown URL, and for /dev or /admin when the user lacks access.
function NotFoundPage() {
  return (
    <section className="content-section">
      <div className="empty-state card-panel">
        <h1>Page not found</h1>
        <p>The page you were looking for does not exist or has moved.</p>
        <Link to="/" className="primary-button">Back to home</Link>
      </div>
    </section>
  )
}

// The root component: restores the session on load, owns sign-in/out, the library and
// the developer's game list, and maps every URL to its page inside the shared Layout.
function App() {
  const [userProfile, setUserProfile] = useState(null)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Bumped by "Retry" to run the session check again.
  const [sessionCheckAttempt, setSessionCheckAttempt] = useState(0)
  const loginInFlight = useRef(false)
  const isAuthenticated = Boolean(userProfile)
  const accountId = userProfile?.id
  const hasDeveloperRole = userProfile?.role === 'developer'
  // Games this developer account is approved for; tagged with the account id so a
  // response for a previous user is never shown after switching accounts.
  const developerGames = useApi(async signal => {
    if (!hasDeveloperRole || !accountId) return null
    const result = await api.devGames(signal)
    if (!Array.isArray(result?.games)) throw new Error('SideQuest returned an invalid claimed-games response.')
    return { accountId, games: result.games }
  }, [accountId, hasDeveloperRole])
  const activeDeveloperGames = hasDeveloperRole ? { ...developerGames,
    data: developerGames.data?.accountId === accountId ? developerGames.data : null,
  } : null
  const isDeveloper = Boolean(activeDeveloperGames?.data?.games.length)
  const library = useLibrary(isAuthenticated)
  const steamLinked = useSteamLinked(isAuthenticated)
  const [actionError, setActionError] = useState('')
  const [notice, setNotice] = useState('')
  const [accountDeleted, setAccountDeleted] = useState(false)
  const navigate = useNavigate()
  // Restore an existing session from its cookie on page load. A 401 or an unconfigured
  // auth server just means "signed out"; anything else shows a retryable error.
  useEffect(() => {
    const controller = new AbortController()
    auth.me(controller.signal).then(user => {
      if (!controller.signal.aborted) setUserProfile(user)
    }).catch(error => {
      if (!controller.signal.aborted) {
        if (error.status === 401 || ['AUTH_NOT_CONFIGURED', 'GOOGLE_NOT_CONFIGURED'].includes(error.code)) setUserProfile(null)
        else setError(error.message)
      }
    }).finally(() => { if (!controller.signal.aborted) setChecking(false) })
    return () => controller.abort()
  }, [sessionCheckAttempt])
  // Runs one sign-in request at a time (a double click can't start two) and stores the user.
  async function authenticate(request) {
    if (loginInFlight.current) return
    loginInFlight.current = true
    setBusy(true)
    try { setUserProfile(await request()); setError(''); setNotice(''); setAccountDeleted(false) }
    finally { loginInFlight.current = false; setBusy(false) }
  }
  const login = credential => authenticate(() => auth.login(credential))
  const passwordLogin = credentials => authenticate(() => auth.passwordLogin(credentials))
  const register = account => authenticate(() => auth.register(account))
  async function logout() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await auth.logout()
      setUserProfile(null)
      window.google?.accounts?.id?.disableAutoSelect()
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  // The server already ended the session. Signing out here makes the edit page's
  // ProtectedRoute redirect home instead of to the sign-in page.
  function onAccountDeleted() {
    setAccountDeleted(true)
    setUserProfile(null)
    setNotice('Your account and its data have been deleted.')
    window.google?.accounts?.id?.disableAutoSelect()
  }
  // Props for any wishlist toggle; signed-out visitors are sent to log in.
  function wishlistProps(gameId) {
    const isWishlisted = library.statuses[gameId] === 'wishlist'
    return {
      isWishlisted,
      busy: Boolean(library.pending[gameId]),
      onToggleWishlist: () => {
        if (!isAuthenticated) { navigate('/login'); return }
        setActionError('')
        library.setStatus(gameId, isWishlisted ? null : 'wishlist').catch(error => setActionError(error.message))
      },
    }
  }

  return (
    <Layout isAuthenticated={isAuthenticated} isAdmin={userProfile?.admin === true} isDeveloper={isDeveloper} hasSteam={steamLinked} onLogout={logout} busy={busy}>
      {error && <div className="card-panel" role="alert">{error} <button type="button" className="secondary-button" onClick={() => { setError(''); setChecking(true); setSessionCheckAttempt(value => value + 1) }}>Retry connection</button></div>}
      {notice && (
        <div className="card-panel notice">
          <p role="status">{notice}</p>
          <button type="button" className="secondary-button" onClick={() => setNotice('')}>Dismiss</button>
        </div>
      )}
      {actionError && <div className="card-panel" role="alert">{actionError} <button type="button" className="secondary-button" onClick={() => setActionError('')}>Dismiss</button></div>}
      {userProfile?.accountTypePending === true && <AccountTypePrompt onChosen={setUserProfile} />}
      {checking ? <p role="status">Checking your session…</p> : <>
      <Routes>
        <Route path="/" element={<LandingPage isAuthenticated={isAuthenticated} wishlistProps={wishlistProps} />} />
        <Route path="/login" element={<LoginPage key="login" isAuthenticated={isAuthenticated} onLogin={login} onPasswordLogin={passwordLogin} onRegister={register} busy={busy} />} />
        <Route path="/register" element={<LoginPage key="register" registering isAuthenticated={isAuthenticated} onLogin={login} onPasswordLogin={passwordLogin} onRegister={register} busy={busy} />} />
        <Route path="/community-guidelines" element={<CommunityGuidelines />} />
        <Route path="/games" element={<GameDiscoveryPage wishlistProps={wishlistProps} />} />
        <Route
          path="/games/:gameId"
          element={<GameDetailsPage key={accountId} developerGames={activeDeveloperGames} isAuthenticated={isAuthenticated} userId={userProfile?.id} library={library} onError={setActionError} />}
        />
        <Route path="/rankings" element={<RankingsPage wishlistProps={wishlistProps} />} />
        <Route path="/users/:userId" element={<UserProfilePage isAuthenticated={isAuthenticated} viewerId={accountId} />} />
        <Route path="/users/:userId/followers" element={<FollowListPage key="followers" list="followers" />} />
        <Route path="/users/:userId/following" element={<FollowListPage key="following" list="following" />} />
        <Route
          path="/profile"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <ProfilePage user={userProfile} library={library} developerGames={activeDeveloperGames} />
            </ProtectedRoute>
          }
        />
        <Route
          path="/profile/edit"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} signedOutTo={accountDeleted ? '/' : '/login'}>
              <EditProfilePage user={userProfile} onAccountDeleted={onAccountDeleted} onProfileSaved={updated => setUserProfile(previous => (
                previous?.id === updated.id ? { ...previous, ...updated } : previous
              ))} />
            </ProtectedRoute>
          }
        />
        <Route
          path="/wishlist"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <LibraryPage status="wishlist" title="My Wishlist" subtitle="Saved for later." emptyText="Add games you want to play." library={library} onError={setActionError} />
            </ProtectedRoute>
          }
        />
        <Route
          path="/backlog"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <LibraryPage status="backlog" title="My Backlog" subtitle="Games planned for future play." emptyText="Add games you own but haven't played yet." library={library} onError={setActionError} />
            </ProtectedRoute>
          }
        />
        <Route path="/steam" element={<ProtectedRoute isAuthenticated={isAuthenticated}><SteamPage library={library} onError={setActionError} /></ProtectedRoute>} />
        <Route path="/dev" element={<ProtectedRoute isAuthenticated={isAuthenticated}>{activeDeveloperGames ? <DeveloperPage key={accountId} games={activeDeveloperGames} /> : <NotFoundPage />}</ProtectedRoute>} />
        <Route path="/admin" element={<ProtectedRoute isAuthenticated={isAuthenticated}>{userProfile?.admin ? <AdminPage /> : <NotFoundPage />}</ProtectedRoute>} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </>}
    </Layout>
  )
}

export default App
