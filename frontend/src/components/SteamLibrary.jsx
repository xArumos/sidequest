import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { useApi } from '../services/useApi'
import { formatDate } from '../utils/games'
import { STEAM_UNAVAILABLE_MESSAGE, formatDateTime, formatPlaytime, isSteamUnavailable, secureUrl } from '../utils/steam'
import LoadState from './LoadState'
import Pager from './Pager'
import { AchievementList, StaleNote } from './SteamAchievementList'

const SORTS = [
  ['playtime', 'Most played'],
  ['name', 'Name'],
  ['recent', 'Recently played'],
]

function UnavailableNotice({ onRetry }) {
  return <div className="notice steam-unavailable" role="alert">
    <p>{STEAM_UNAVAILABLE_MESSAGE}</p>
    <button type="button" className="secondary-button" onClick={onRetry}>Try again</button>
  </div>
}

function achievementsErrorMessage(error) {
  if (error.code === 'STEAM_GAME_NOT_OWNED') return 'This game is no longer in your synced library. Sync your library to refresh it.'
  return error.message
}

// Achievement progress for one owned game, loaded when its row is expanded (#45, #56).
function SteamAchievements({ appId }) {
  const { data, error, loading, reload } = useApi(signal => api.steamAchievements(appId, signal), [appId])
  if (loading) return <p role="status">Loading achievements…</p>
  if (error) {
    if (isSteamUnavailable(error)) return <UnavailableNotice onRetry={reload} />
    return <div className="notice" role="alert">
      <p>{achievementsErrorMessage(error)}</p>
      <button type="button" className="secondary-button" onClick={reload}>Try again</button>
    </div>
  }
  const achievements = data?.achievements ?? []
  return <>
    {data?.stale && <StaleNote fetchedAt={data.fetchedAt} />}
    {!data?.hasAchievements ? <p className="subtle-text">No achievements for this game.</p> : <>
      <p className="steam-progress"><strong>{data.unlocked} / {data.total} unlocked</strong></p>
      <AchievementList achievements={achievements} />
      {achievements.length < data.total && <p className="subtle-text">Steam did not send details for the locked achievements.</p>}
    </>}
  </>
}

function SteamGameRow({ game, renderActions }) {
  const [open, setOpen] = useState(false)
  const name = game.name || `Steam app ${game.appId}`
  const icon = secureUrl(game.iconUrl)
  const panelId = `steam-achievements-${game.appId}`
  const details = [formatPlaytime(game.playtimeMinutes), game.lastPlayedAt && `Last played ${formatDate(game.lastPlayedAt)}`]
  return <li className="review-item steam-game">
    <div className="steam-game-row">
      {icon
        ? <img src={icon} width="32" height="32" alt="" loading="lazy" referrerPolicy="no-referrer" />
        : <span className="steam-icon-placeholder" aria-hidden="true" />}
      <div className="steam-game-info">
        {game.gameId ? <Link to={`/games/${game.gameId}`}><strong>{name}</strong></Link> : <strong>{name}</strong>}
        <span className="steam-game-meta">{details.filter(Boolean).join(' · ')}</span>
      </div>
      {renderActions && game.gameId && <div className="steam-game-actions">{renderActions(game)}</div>}
      <button
        type="button" className="secondary-button" aria-expanded={open} aria-controls={panelId}
        aria-label={`${open ? 'Hide' : 'Show'} achievements for ${name}`} onClick={() => setOpen(value => !value)}
      >
        {open ? 'Hide achievements' : 'Show achievements'}
      </button>
    </div>
    <div id={panelId} className="steam-achievements-panel" hidden={!open}>
      {open && <SteamAchievements appId={game.appId} />}
    </div>
  </li>
}

const EMPTY_TEXT = {
  '': 'No games yet — press Sync library.',
  unmatched: 'Every synced game is in the SideQuest catalog.',
  unplayed: 'No matched games with zero playtime.',
}

// The signed-in user's synced Steam library (#44), shown on their profile and
// on /steam (#90). Every failure stays inside this panel so the rest of the page
// still works. `renderActions(game)`, if given, adds controls to each game
// matched to the SideQuest catalog.
export default function SteamLibrary({ version = 0, onPrivate, renderActions }) {
  const [sort, setSort] = useState('playtime')
  const [page, setPage] = useState(1)
  // '' (all games), 'unmatched' (not in the catalog) or 'unplayed' (matched, 0 minutes).
  const [filter, setFilter] = useState('')
  const [seenVersion, setSeenVersion] = useState(version)
  if (version !== seenVersion) {
    // A new sync can change how many pages there are, so start from the first.
    setSeenVersion(version)
    setPage(1)
  }
  const library = useApi(
    signal => api.steamLibrary({ page, sort, unmatched: filter === 'unmatched', ...(filter === 'unplayed' && { unplayed: true }) }, signal),
    [page, sort, filter, version],
  )
  const { data, error, loading, reload } = library
  const isPrivate = error?.code === 'STEAM_PROFILE_PRIVATE'

  // The profile's Steam panel shows the privacy steps and the retry button.
  useEffect(() => {
    if (isPrivate) onPrivate?.(error)
  }, [isPrivate, error, onPrivate])

  function chooseFilter(value) {
    setFilter(value)
    setPage(1)
  }

  const games = data?.games ?? []
  let body
  if (isPrivate) {
    body = <p className="subtle-text">Your Steam library is hidden while your Steam game details are private.{' '}
      {onPrivate ? 'Follow the steps above, then try again.' : <>Open <Link to="/profile">your profile</Link> for the steps to fix it.</>}</p>
  } else if (error && isSteamUnavailable(error)) {
    body = <UnavailableNotice onRetry={reload} />
  } else {
    body = <LoadState loading={loading && !data} error={error} onRetry={reload}>
      {games.length === 0
        ? <p className="subtle-text">{EMPTY_TEXT[filter]}</p>
        : <ul className="review-list steam-games" aria-busy={loading}>
          {games.map(game => <SteamGameRow key={game.appId} game={game} renderActions={renderActions} />)}
        </ul>}
      <Pager page={data?.page ?? page} pages={data?.pages} onPage={setPage} />
    </LoadState>
  }

  return <section className="card-panel steam-library" aria-labelledby="steam-library-heading">
    <div className="panel-header">
      <h2 id="steam-library-heading">Steam library</h2>
      <label className="steam-sort">
        Sort by{' '}
        <select className="compact-select" value={sort} onChange={event => { setSort(event.target.value); setPage(1) }}>
          {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>
    <label className="steam-filter">
      <input type="checkbox" checked={filter === 'unmatched'} onChange={event => chooseFilter(event.target.checked ? 'unmatched' : '')} />
      {' '}Only games not in the SideQuest catalog
    </label>
    <label className="steam-filter">
      <input type="checkbox" checked={filter === 'unplayed'} onChange={event => chooseFilter(event.target.checked ? 'unplayed' : '')} />
      {' '}Not played yet (in the catalog, no playtime)
    </label>
    {data?.syncedAt && <p className="subtle-text">
      {data.total} {data.total === 1 ? 'game' : 'games'} · Last synced {formatDateTime(data.syncedAt)}
    </p>}
    {data?.stale && <StaleNote fetchedAt={data.fetchedAt ?? data.syncedAt} />}
    {body}
  </section>
}
