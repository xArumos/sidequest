// Developer and admin pages (PBI-32, 33): requesting developer access on a game page,
// the developer dashboard and review moderation (/dev), and the admin queue (/admin).
// The server checks every permission; these components only show what it allows.
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import ConfirmationDialog from '../components/ConfirmationDialog'
import { DEVELOPER_DISCLAIMER } from '../components/AccountTypeFields'
import LoadState from '../components/LoadState'
import Pager from '../components/Pager'
import { api } from '../services/api'
import { useApi } from '../services/useApi'
import { formatDate, stars } from '../utils/games'

// Longest justification or removal reason the server accepts, in characters.
const MAX_TEXT = 500
// [API value, label] pairs for the review sort, request status and rating menus.
const REVIEW_SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['highest', 'Highest rated'], ['lowest', 'Lowest rated']]
const REQUEST_STATUSES = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All']]
const RATINGS = [1, 2, 3, 4, 5]

// A polite status message that takes focus whenever a new one appears, so keyboard
// and screen reader users are not dropped to the page body when the control they
// used disappears. `message` is { text } so repeating the same text still refocuses.
export function ActionStatus({ message }) {
  const ref = useRef(null)
  useEffect(() => { if (message) ref.current?.focus() }, [message])
  return <div ref={ref} role="status" tabIndex={-1} className="action-status">{message && <p>{message.text}</p>}</div>
}

// Cancelling a form unmounts it along with the focused control; this returns focus
// to the button that opened it. Returns [ref for that button, function to call on cancel].
function useReturnFocus() {
  const pending = useRef(false)
  const ref = node => {
    if (node && pending.current) { node.focus(); pending.current = false }
  }
  return [ref, () => { pending.current = true }]
}

// The reviewer's name, linked to their profile, or "Former player" if the account was deleted.
function Reviewer({ user }) {
  return user ? <Link to={`/users/${user.id}`}><strong>{user.displayName}</strong></Link> : <strong>Former player</strong>
}

// On a game page: request developer access, or show the request's state (PBI-32).
export function DeveloperAccess({ gameId, title, onClaim }) {
  const mine = useApi(signal => api.myDeveloperRequest(gameId, signal), [gameId])
  const [open, setOpen] = useState(false)
  const [justification, setJustification] = useState('')
  const [request, setRequest] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef(null)
  const errorId = useId()
  const [opener, returnFocus] = useReturnFocus()
  const current = request ?? mine.data?.request

  function cancel() {
    returnFocus()
    setOpen(false)
    setError('')
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setError('')
    if (!justification.trim()) {
      setError('Tell us how you worked on this game.')
      field.current?.focus()
      return
    }
    setBusy(true)
    try {
      const result = await api.requestDeveloperAccess(gameId, justification.trim())
      if (!['pending', 'approved', 'rejected'].includes(result?.request?.status)) {
        throw new Error('SideQuest could not confirm this game claim. Check the claim status before trying again.')
      }
      setRequest(result.request)
      setOpen(false)
      mine.reload()
      onClaim()
    } catch (error) {
      setError(error.message)
      if (error.status === 409) { setOpen(false); mine.reload(); onClaim() }
    } finally { setBusy(false) }
  }

  return <div className="developer-access">
    {!open && error && <p role="alert">{error}</p>}
    <LoadState loading={mine.loading && !mine.data && !request} error={mine.error} onRetry={mine.reload}>
      {current?.status === 'approved' && <p role="status">Game claim approved. <Link className="text-link" to={`/dev?gameId=${encodeURIComponent(gameId)}`}>Open developer reviews</Link></p>}
      {current?.status === 'pending' && <p role="status">Developer access requested on {formatDate(current.requestedAt)}. Waiting for approval.</p>}
      {current?.status === 'rejected' && <p>Your developer access request was not approved.</p>}
      {mine.data && !current && !open && !mine.loading && <button ref={opener} type="button" className="secondary-button" onClick={() => { setError(''); setOpen(true) }}>Claim This Game</button>}
    </LoadState>
    {open && <ConfirmationDialog title={`Claim ${title}`} busy={busy} initialFocus={field} onCancel={cancel}>
      <p>Confirm that you represent this game. An admin reviews each claim before granting moderation access.</p>
      <form className="stack-form" onSubmit={submit} noValidate>
        <fieldset disabled={busy}>
          <label>How did you work on this game?
            <textarea ref={field} rows={3} required maxLength={MAX_TEXT} value={justification}
              aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
              onChange={event => { setJustification(event.target.value); setError('') }} />
          </label>
          <p className="subtle-text">{justification.length}/{MAX_TEXT} characters.</p>
          <div className="inline-actions">
            <button className="primary-button" type="submit">{busy ? 'Sending…' : 'Send request'}</button>
            <button className="secondary-button" type="button" onClick={cancel}>Cancel</button>
          </div>
        </fieldset>
        {error && <p id={errorId} role="alert">{error}</p>}
      </form>
    </ConfirmationDialog>}
  </div>
}

// Reasons a developer can pick when removing a review (see the Community Guidelines).
const REMOVAL_REASONS = [
  'Harassment or abusive language',
  'Hate speech',
  'Spam or advertising',
  'Inappropriate content',
  'Other terms-of-service violation',
]

// "Remove review" button for a developer, with a confirmation dialog that asks for a
// reason. Calls onRemoved after the server confirms, so the list can refresh.
export function DeveloperModeration({ review, onRemoved }) {
  const [removing, setRemoving] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef(null)
  const errorId = useId()
  const [opener, returnFocus] = useReturnFocus()
  const author = review.user?.displayName ?? 'a former player'

  function cancel() {
    returnFocus()
    setRemoving(false)
    setReason('')
    setError('')
  }

  async function remove(event) {
    event.preventDefault()
    if (busy) return
    setError('')
    if (!REMOVAL_REASONS.includes(reason)) {
      setError('Give a reason for removing this review.')
      field.current?.focus()
      return
    }
    setBusy(true)
    try {
      const result = await api.removeReview(review.id, reason)
      if (result?.review?.id !== review.id) throw new Error('SideQuest could not confirm review removal.')
      setRemoving(false)
      setReason('')
      onRemoved()
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }

  return removing ? <ConfirmationDialog title={`Remove review by ${author}`} busy={busy} initialFocus={field} onCancel={cancel}>
    {review.rating != null && <p>Rating {review.rating} out of 5</p>}
    {review.text && <p>{review.text}</p>}
    <p className="subtle-text">The review is hidden from everyone else and no longer counts toward the rating. Its author still sees it with this reason.</p>
    <p className="subtle-text">Review the <Link className="text-link" to="/community-guidelines" target="_blank" rel="noopener noreferrer">Community Guidelines (opens in a new tab)</Link> before removing this review.</p>
    <form className="stack-form" onSubmit={remove} noValidate>
      <fieldset disabled={busy}>
        <label>Reason for removal
          <select ref={field} required value={reason} aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined} onChange={event => { setReason(event.target.value); setError('') }}>
            <option value="">Select a reason</option>
            {REMOVAL_REASONS.map(option => <option key={option}>{option}</option>)}
          </select>
        </label>
        <div className="inline-actions">
          <button className="danger-button" type="submit">{busy ? 'Removing…' : 'Remove review'}</button>
          <button className="secondary-button" type="button" onClick={cancel}>Cancel</button>
        </div>
      </fieldset>
      {error && <p id={errorId} role="alert">{error}</p>}
    </form>
  </ConfirmationDialog> : <button ref={opener} type="button" className="secondary-button"
    aria-label={`Remove review by ${author}`} onClick={() => setRemoving(true)}>Remove Review</button>
}

// One review in the developer's list: reviewer, stars, game, date, text, and the remove button.
function DeveloperReview({ review, canModerate, onRemoved }) {
  return <article className="review-item">
    <div className="review-header">
      <div>
        <Reviewer user={review.user} />
        <p role="img" aria-label={review.rating ? `${review.rating} out of 5 stars` : 'No rating'}>{stars(review.rating)}</p>
      </div>
      <span className="review-title">{[review.game?.title, formatDate(review.createdAt)].filter(Boolean).join(' · ')}</span>
    </div>
    {review.text && <p>{review.text}</p>}
    {canModerate && <DeveloperModeration review={review} onRemoved={onRemoved} />}
  </article>
}

// Profile panel for developer accounts: the games they're approved for, with links to
// each game and to its moderation view.
export function DeveloperDashboard({ games }) {
  return <section className="card-panel" aria-labelledby="developer-dashboard">
    <h2 id="developer-dashboard">Developer Dashboard</h2>
    <p>Game Developer</p>
    <p className="subtle-text">{DEVELOPER_DISCLAIMER}</p>
    <h3>Claimed games</h3>
    <LoadState loading={games.loading && !games.data} error={games.error} onRetry={games.reload}>
      {games.data?.games.length ? <ul>
        {games.data.games.map(game => <li key={game.id}>
          <Link to={`/games/${encodeURIComponent(game.id)}`}>{game.title}</Link>{' · '}
          <Link to={`/dev?gameId=${encodeURIComponent(game.id)}`} aria-label={`Moderate reviews for ${game.title}`}>Moderate reviews</Link>
        </li>)}
      </ul> : <p>No approved game claims yet. <Link to="/games">Browse games</Link></p>}
    </LoadState>
  </section>
}

// Filter defaults. Only values that differ from these are written to the URL.
const NO_FILTERS = { gameId: '', sort: 'newest', minRating: '', maxRating: '', from: '', to: '', hasText: '' }
const FILTER_KEYS = Object.keys(NO_FILTERS)
// The YYYY-MM-DD format a date input produces.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// Reads the filters and page from the query string. Values the controls cannot show
// fall back to the defaults, so a hand-edited or stale link still works (#75).
function readFilters(params) {
  const get = name => params.get(name) ?? ''
  const rating = name => (RATINGS.includes(Number(get(name))) ? get(name) : '')
  const date = name => (ISO_DATE.test(get(name)) ? get(name) : '')
  const page = Number(get('page'))
  return {
    filters: {
      gameId: get('gameId'),
      sort: REVIEW_SORTS.some(([value]) => value === get('sort')) ? get('sort') : NO_FILTERS.sort,
      minRating: rating('minRating'),
      maxRating: rating('maxRating'),
      from: date('from'),
      to: date('to'),
      hasText: ['true', 'false'].includes(get('hasText')) ? get('hasText') : '',
    },
    page: Number.isInteger(page) && page > 1 ? page : 1,
  }
}

// The reverse of readFilters: the query string for these filters and page, leaving
// out defaults so URLs stay short.
function writeFilters(filters, page) {
  const params = new URLSearchParams()
  for (const name of FILTER_KEYS) if (filters[name] && filters[name] !== NO_FILTERS[name]) params.set(name, filters[name])
  if (page > 1) params.set('page', String(page))
  return params
}

// Reviews of the signed-in developer's games, with filters (PBI-32, PBI-33). The
// filters and page live in the query string, so a filtered view can be shared,
// bookmarked or reloaded (#75).
export function DeveloperPage({ games }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const { filters, page } = readFilters(searchParams)
  // Every filter and the page, normalised; it stands in for them as the load dependency.
  const key = writeFilters(filters, page).toString()
  const [success, setSuccess] = useState(null)
  const problem = filters.minRating && filters.maxRating && Number(filters.minRating) > Number(filters.maxRating)
    ? 'The minimum rating must not be above the maximum.'
    : filters.from && filters.to && filters.from > filters.to ? 'The start date must not be after the end date.' : ''
  const myGames = games.data?.games ?? []
  const hasAccess = myGames.length > 0 && (!filters.gameId || myGames.some(game => game.id === filters.gameId))
  const reviews = useApi(signal => (problem || !hasAccess ? Promise.resolve(null) : api.devReviews({ ...filters, page, limit: 20 }, signal)),
    [key, problem, hasAccess])
  // Any new query makes an earlier success message stale. Edits replace the history
  // entry instead of adding one per change.
  const query = (nextFilters, nextPage = 1) => {
    setSearchParams(writeFilters(nextFilters, nextPage), { replace: true })
    setSuccess(null)
  }
  const change = name => event => query({ ...filters, [name]: event.target.value })
  const filtered = FILTER_KEYS.some(name => filters[name] !== NO_FILTERS[name])
  // The clear buttons disappear once nothing is filtered, so focus moves to the first filter.
  const firstFilter = useRef(null)
  const clear = () => { query(NO_FILTERS); firstFilter.current?.focus() }

  function onRemoved() {
    setSuccess({ text: 'Review removed.' })
    reviews.reload()
  }

  return <section className="content-section">
    <div className="section-header-inline">
      <h1>Developer reviews</h1>
      <p className="subtle-text">Read and moderate reviews of the games you develop.</p>
    </div>
    <LoadState loading={games.loading && !games.data} error={games.error} onRetry={games.reload}>
      {myGames.length === 0 ? (
        <div className="empty-state card-panel">
          <h3>No developer access yet</h3>
          <p>Open one of your games and choose &ldquo;Claim This Game&rdquo;. <Link to="/games">Browse games</Link></p>
        </div>
      ) : <>
        <div className="filter-panel developer-filters">
          <div className="developer-filter-selects">
            <select ref={firstFilter} aria-label="Game" value={filters.gameId} onChange={change('gameId')}>
              <option value="">All my games</option>
              {myGames.map(game => <option key={game.id} value={game.id}>{game.title}</option>)}
            </select>
            <select aria-label="Sort reviews" value={filters.sort} onChange={change('sort')}>
              {REVIEW_SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <select aria-label="Written text" value={filters.hasText} onChange={change('hasText')}>
              <option value="">With or without text</option>
              <option value="true">With written text</option>
              <option value="false">Rating only</option>
            </select>
            <select aria-label="Minimum rating" value={filters.minRating} onChange={change('minRating')}>
              <option value="">Any minimum rating</option>
              {RATINGS.map(rating => <option key={rating} value={rating}>At least {rating} {rating === 1 ? 'star' : 'stars'}</option>)}
            </select>
            <select aria-label="Maximum rating" value={filters.maxRating} onChange={change('maxRating')}>
              <option value="">Any maximum rating</option>
              {RATINGS.map(rating => <option key={rating} value={rating}>At most {rating} {rating === 1 ? 'star' : 'stars'}</option>)}
            </select>
          </div>
          <div className="two-field-row developer-filter-dates">
            <label className="date-field">From<input type="date" value={filters.from} max={filters.to || undefined} onChange={change('from')} /></label>
            <label className="date-field">To<input type="date" value={filters.to} min={filters.from || undefined} onChange={change('to')} /></label>
          </div>
        </div>
        <div className="inline-actions">
          {filtered && <button type="button" className="secondary-button" onClick={clear}>Clear filters</button>}
          {reviews.data && <p role="status" className="subtle-text">{reviews.data.total} {reviews.data.total === 1 ? 'review' : 'reviews'} found</p>}
        </div>
        <ActionStatus message={success} />
        {problem || !hasAccess ? <p role="alert">{problem || 'You do not have access to review moderation for this game.'}</p> : (
          <div className="card-panel">
            <LoadState loading={reviews.loading && !reviews.data} error={reviews.error} onRetry={reviews.reload}>
              <div className="review-list">
                {reviews.data?.reviews.length
                  ? reviews.data.reviews.map(review => <DeveloperReview key={review.id} review={review} canModerate={myGames.some(game => game.id === review.game?.id)} onRemoved={onRemoved} />)
                  : <div className="empty-state">
                    <p className="subtle-text">No reviews match these filters.</p>
                    {filtered && <button type="button" className="link-button" onClick={clear}>Clear all filters</button>}
                  </div>}
              </div>
              <Pager page={page} pages={reviews.data?.pages} onPage={next => query(filters, next)} />
            </LoadState>
          </div>
        )}
      </>}
    </LoadState>
  </section>
}

// Admin tooling for developer access requests (#93).
export function AdminPage() {
  const [status, setStatus] = useState('pending')
  const [page, setPage] = useState(1)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(null)
  const list = useApi(signal => api.developerRequests({ status, page, limit: 20 }, signal), [status, page])
  async function decide(request, action) {
    setBusyId(request.id); setError(''); setSuccess(null)
    try {
      await api.decideDeveloperRequest(request.id, action)
      const text = action === 'approve' ? 'Developer access approved.'
        : request.status === 'approved' ? 'Developer access revoked.' : 'Developer access rejected.'
      setSuccess({ text })
      list.reload()
    } catch (error) { setError(error.message) }
    finally { setBusyId(null) }
  }
  return <section className="content-section">
    <div className="section-header-inline">
      <h1>Admin</h1>
      <p className="subtle-text">Approve or reject developer access requests.</p>
    </div>
    <div className="card-panel">
      <div className="panel-header">
        <h2>Developer requests</h2>
        <select aria-label="Request status" className="compact-select" value={status} onChange={event => { setStatus(event.target.value); setPage(1); setSuccess(null) }}>
          {REQUEST_STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {error && <p role="alert">{error}</p>}
      <ActionStatus message={success} />
      <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload}>
        <div className="review-list">
          {list.data?.requests.length ? list.data.requests.map(request => (
            <article key={request.id} className="review-item request-item">
              <div className="review-header">
                <div>
                  <Reviewer user={request.user} />
                  <span className="request-game subtle-text">for {request.game ? <Link className="text-link" to={`/games/${request.game.id}`}>{request.game.title}</Link> : 'a deleted game'}</span>
                </div>
                <span className="review-title">{[request.status[0].toUpperCase() + request.status.slice(1), formatDate(request.requestedAt)].join(' · ')}</span>
              </div>
              {request.justification && <p>{request.justification}</p>}
              <div className="inline-actions">
                {request.status !== 'approved' && <button type="button" className="primary-button" disabled={busyId === request.id}
                  aria-label={`Approve ${request.user?.displayName ?? 'request'} for ${request.game?.title ?? 'this game'}`} onClick={() => decide(request, 'approve')}>Approve</button>}
                {request.status !== 'rejected' && <button type="button" className="secondary-button" disabled={busyId === request.id}
                  aria-label={`${request.status === 'approved' ? 'Revoke' : 'Reject'} ${request.user?.displayName ?? 'request'} for ${request.game?.title ?? 'this game'}`} onClick={() => decide(request, 'reject')}>
                  {request.status === 'approved' ? 'Revoke' : 'Reject'}
                </button>}
              </div>
            </article>
          )) : <p className="subtle-text">No {status === 'all' ? '' : `${status} `}developer requests.</p>}
        </div>
        <Pager page={page} pages={list.data?.pages} onPage={next => { setPage(next); setSuccess(null) }} />
      </LoadState>
    </div>
  </section>
}
