import { Link } from 'react-router-dom'
import LoadState from '../components/LoadState'
import SteamLibrary from '../components/SteamLibrary'
import { api } from '../services/api'
import { useApi } from '../services/useApi'

const STATUS_TEXT = { wishlist: 'On your wishlist', backlog: 'In your backlog', playing: 'Playing', played: 'Played' }

// "Mark as played" and "Add to backlog" for one owned game that is in the
// catalog. `library` is App's useLibrary(): the same status the game pages set.
function QuickLog({ game, library, onError }) {
  const status = library.statuses[game.gameId]
  const busy = Boolean(library.pending[game.gameId])
  const name = game.name || `Steam app ${game.appId}`
  async function setStatus(next) {
    try { await library.setStatus(game.gameId, next) } catch (error) { onError(error.message) }
  }
  return <>
    {status && <span className="tag steam-log-status">{STATUS_TEXT[status] ?? status}</span>}
    <button type="button" className="secondary-button" disabled={busy || status === 'played'}
      aria-label={`Mark as played: ${name}`} onClick={() => setStatus('played')}>
      Mark as played
    </button>
    <button type="button" className="secondary-button" disabled={busy || status === 'backlog'}
      aria-label={`Add to backlog: ${name}`} onClick={() => setStatus('backlog')}>
      Add to backlog
    </button>
  </>
}

// The signed-in user's Steam library with quick-log actions (#90).
export default function SteamPage({ library, onError }) {
  const connection = useApi(api.steamConnection, [])
  return <section className="content-section">
    <div className="section-header-inline">
      <h1>Your Steam games</h1>
      <p className="subtle-text">Log the games you own: mark them played, or add unplayed ones to your backlog.</p>
    </div>
    <LoadState loading={connection.loading} error={connection.error} onRetry={connection.reload}>
      {connection.data?.steamId
        ? <SteamLibrary renderActions={game => <QuickLog game={game} library={library} onError={onError} />} />
        : <div className="empty-state card-panel">
          <h2>Steam is not connected</h2>
          <p>Connect Steam on <Link to="/profile">your profile</Link> and sync your library to see your games here.</p>
        </div>}
    </LoadState>
  </section>
}
