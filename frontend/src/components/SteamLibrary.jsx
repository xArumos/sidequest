import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { useApi } from '../services/useApi'
import { formatDate } from '../utils/games'
import { STEAM_UNAVAILABLE_MESSAGE, formatDateTime, formatPlaytime, isSteamUnavailable, secureUrl } from '../utils/steam'
import LoadState from './LoadState'
import Pager from './Pager'

const SORTS = [
  ['playtime', 'Most played'],
  ['name', 'Name'],
  ['recent', 'Recently played'],
]

// Cached Steam data is still shown when Steam can't refresh it (#57).
function StaleNote({ fetchedAt }) {
  const updated = formatDateTime(fetchedAt)
  return <p className="steam-stale" role="note">
    Steam data may be out of date{updated && ` (last updated ${updated})`}.
  </p>
}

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
      {achievements.length > 0 && <ul className="steam-achievements">
        {achievements.map(achievement => {
          const icon = secureUrl(achievement.iconUrl)
          return <li key={achievement.apiName} className={achievement.unlocked ? 'unlocked' : 'locked'}>
            {icon
              ? <img src={icon} width="32" height="32" alt="" loading="lazy" referrerPolicy="no-referrer" />
              : <span className="steam-icon-placeholder" aria-hidden="true" />}
            <div>
              <strong>{achievement.name || achievement.apiName}</strong>
              {achievement.description && <span className="steam-achievement-description">{achievement.description}</span>}
              <span className="steam-achievement-state">
                {achievement.unlocked
                  ? `Unlocked${achievement.unlockedAt ? ` ${formatDate(achievement.unlockedAt)}` : ''}`
                  : 'Locked'}
              </span>
            </div>
          </li>
        })}
      </ul>}
      {achievements.length < data.total && <p className="subtle-text">Steam did not send details for the locked achievements.</p>}
    </>}
  </>
}

function SteamGameRow({ game }) {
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

// The signed-in user's synced Steam library (#44), shown on their own profile.
// Every failure stays inside this panel so the rest of the profile still works.
export default function SteamLibrary({ version = 0, onPrivate }) {
  const [sort, setSort] = useState('playtime')
  const [page, setPage] = useState(1)
  const [unmatched, setUnmatched] = useState(false)
  const [seenVersion, setSeenVersion] = useState(version)
  if (version !== seenVersion) {
    // A new sync can change how many pages there are, so start from the first.
    setSeenVersion(version)
    setPage(1)
  }
  const library = useApi(
    signal => api.steamLibrary({ page, sort, unmatched }, signal),
    [page, sort, unmatched, version],
  )
  const { data, error, loading, reload } = library
  const isPrivate = error?.code === 'STEAM_PROFILE_PRIVATE'

  // The profile's Steam panel shows the privacy steps and the retry button.
  useEffect(() => {
    if (isPrivate) onPrivate?.(error)
  }, [isPrivate, error, onPrivate])

  const games = data?.games ?? []
  let body
  if (isPrivate) {
    body = <p className="subtle-text">Your Steam library is hidden while your Steam game details are private. Follow the steps above, then try again.</p>
  } else if (error && isSteamUnavailable(error)) {
    body = <UnavailableNotice onRetry={reload} />
  } else {
    body = <LoadState loading={loading && !data} error={error} onRetry={reload}>
      {games.length === 0
        ? <p className="subtle-text">{unmatched ? 'Every synced game is in the SideQuest catalog.' : 'No games yet — press Sync library.'}</p>
        : <ul className="review-list steam-games" aria-busy={loading}>
          {games.map(game => <SteamGameRow key={game.appId} game={game} />)}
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
      <input type="checkbox" checked={unmatched} onChange={event => { setUnmatched(event.target.checked); setPage(1) }} />
      {' '}Only games not in the SideQuest catalog
    </label>
    {data?.syncedAt && <p className="subtle-text">
      {data.total} {data.total === 1 ? 'game' : 'games'} · Last synced {formatDateTime(data.syncedAt)}
    </p>}
    {data?.stale && <StaleNote fetchedAt={data.fetchedAt ?? data.syncedAt} />}
    {body}
  </section>
}
