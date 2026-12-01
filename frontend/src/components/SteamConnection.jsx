// The Steam panel on the profile page (PBI-23 to 27): connect or disconnect Steam, sync
// the library, and explain what went wrong (private profile, Steam down, cooldown).
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { useApi } from '../services/useApi'
import {
  STEAM_PRIVACY_SETTINGS_URL, STEAM_UNAVAILABLE_MESSAGE, cooldownMinutes, isSteamUnavailable, secureUrl,
} from '../utils/steam'
import SteamLibrary from './SteamLibrary'

// Messages for the ?steam=<result> the server adds when Steam sends the user back.
const messages = {
  cancelled: 'Steam sign-in was cancelled.',
  expired: 'This connection attempt expired. Start again to connect Steam.',
  failed: 'Steam sign-in could not be verified. Please try again.',
  'in-use': 'That Steam account is already connected to another SideQuest account.',
}

// What to show for a failed sync. Private profiles get their own help panel (#55).
function syncErrorMessage(error) {
  if (error.code === 'STEAM_SYNC_COOLDOWN') return `Synced recently — try again in ${cooldownMinutes(error)} min.`
  if (error.code === 'STEAM_NOT_LINKED') return 'Steam is no longer connected to your account. Connect it again to sync.'
  if (isSteamUnavailable(error)) return STEAM_UNAVAILABLE_MESSAGE
  return error.message
}

// Step-by-step instructions for making Steam game details public, with a retry button.
function PrivacyHelp({ error, onRetry, retrying }) {
  return <div className="steam-privacy" role="alert">
    <p>{error.message || 'Your Steam game details are private, so SideQuest cannot read your library.'}</p>
    <ol>
      <li>In Steam, open your <strong>Profile</strong> and choose <strong>Edit Profile</strong>.</li>
      <li>Open <strong>Privacy Settings</strong>.</li>
      {error.details?.privacy === 'profile' && <li>Set <strong>My profile</strong> to <strong>Public</strong>.</li>}
      <li>Set <strong>Game details</strong> to <strong>Public</strong>.</li>
      <li>To share playtime, also uncheck <strong>Always keep my total playtime private</strong>.</li>
    </ol>
    <div className="inline-actions">
      <a href={STEAM_PRIVACY_SETTINGS_URL} target="_blank" rel="noopener noreferrer">Open Steam privacy settings</a>
      <button type="button" className="secondary-button" disabled={retrying} onClick={onRetry}>Try again</button>
    </div>
  </div>
}

// Shows "Connect Steam" when no account is linked; otherwise the Steam profile, Sync and
// Disconnect buttons, and the synced library.
export default function SteamConnection() {
  const { data, error: statusError, loading, reload } = useApi(api.steamConnection, [])
  const [params, setParams] = useSearchParams()
  const [connecting, setConnecting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [disconnected, setDisconnected] = useState(false)
  const [error, setError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncResult, setSyncResult] = useState(null)
  const [syncError, setSyncError] = useState(null)
  const [libraryVersion, setLibraryVersion] = useState(0)
  const account = disconnected ? null : data
  // The outcome of a Steam sign-in that just returned here, e.g. ?steam=linked.
  const steamResult = params.get('steam')
  const callbackMessage = Object.hasOwn(messages, steamResult) ? messages[steamResult] : ''
  const avatarUrl = secureUrl(account?.avatarUrl)
  const profileUrl = secureUrl(account?.profileUrl)

  useEffect(() => {
    // Back navigation can restore the page from the browser's page cache.
    function restore(event) {
      if (event.persisted) {
        setConnecting(false)
        setDisconnected(false)
        reload()
      }
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [reload])

  function connect(event) {
    if (connecting) {
      event.preventDefault()
      return
    }
    setConnecting(true)
  }

  async function sync() {
    if (syncing) return
    setSyncing(true)
    setSyncResult(null)
    setSyncError(null)
    try {
      setSyncResult(await api.syncSteam())
      setLibraryVersion(version => version + 1)
    } catch (error) {
      setSyncError(error)
      if (error.code === 'STEAM_NOT_LINKED') reload()
    } finally {
      setSyncing(false)
    }
  }

  async function disconnect() {
    if (disconnecting || !window.confirm('Disconnect Steam from your SideQuest account?')) return
    setDisconnecting(true)
    setError('')
    try {
      await api.disconnectSteam()
      setDisconnected(true)
      setSyncResult(null)
      setSyncError(null)
      if (params.has('steam')) {
        const next = new URLSearchParams(params)
        next.delete('steam')
        setParams(next, { replace: true })
      }
    } catch (error) {
      setError(error.message)
    } finally {
      setDisconnecting(false)
    }
  }

  const linked = !loading && !statusError && Boolean(account?.steamId)
  const privateProfile = syncError?.code === 'STEAM_PROFILE_PRIVATE'

  return (<>
    <section className="card-panel" aria-labelledby="steam-account-heading">
      <h2 id="steam-account-heading">Steam account</h2>
      <div role="status">
        {loading && 'Checking your Steam connection…'}
        {connecting && 'Opening Steam sign-in…'}
        {disconnected && !connecting && 'Steam account disconnected.'}
        {steamResult === 'cancelled' && callbackMessage}
        {steamResult === 'linked' && !loading && !disconnecting && account?.steamId && 'Steam sign-in completed.'}
        {disconnecting && 'Disconnecting Steam…'}
      </div>
      {statusError && <div>
        <p role="alert">Could not check your Steam connection. {statusError.message}</p>
        <button type="button" className="secondary-button" onClick={reload}>Try again</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {callbackMessage && steamResult !== 'cancelled' && <p role="alert">{callbackMessage}</p>}
      {!loading && !statusError && (account?.steamId ? <>
        <div className="steam-persona">
          {avatarUrl && <img src={avatarUrl} width="48" height="48" alt="" referrerPolicy="no-referrer" />}
          <div>
            <p>Connected to Steam.</p>
            {account.personaName && <p>{account.personaName}</p>}
            <p>Steam ID {account.steamId}</p>
            {profileUrl && <p><a href={profileUrl} referrerPolicy="no-referrer">View Steam profile</a></p>}
            <p><Link to="/steam">Log your Steam games</Link></p>
          </div>
        </div>
        <div className="inline-actions">
          <button type="button" className="primary-button" disabled={syncing || disconnecting} onClick={sync}>
            {syncing ? 'Syncing…' : 'Sync library'}
          </button>
          <button type="button" className="secondary-button" disabled={disconnecting} onClick={disconnect}>
            Disconnect Steam
          </button>
        </div>
        <div role="status" aria-live="polite" className="steam-sync-status">
          {syncing && 'Syncing your Steam library…'}
          {syncResult && `Synced ${syncResult.gameCount} ${syncResult.gameCount === 1 ? 'game' : 'games'}, ${syncResult.matchedCount} matched.`}
        </div>
        {syncError && (privateProfile
          ? <PrivacyHelp error={syncError} onRetry={sync} retrying={syncing} />
          : <p role="alert">{syncErrorMessage(syncError)}</p>)}
      </> : <>
        {steamResult === 'linked' && <p role="alert">
          SideQuest could not confirm the Steam connection.{' '}
          <button type="button" className="secondary-button" onClick={reload}>Check again</button>
        </p>}
        <p>No Steam account connected.</p>
        <form method="post" action={api.steamConnectUrl} onSubmit={connect}>
          <button type="submit" className="secondary-button" disabled={connecting}>Connect Steam</button>
        </form>
      </>)}
    </section>
    {linked && <SteamLibrary version={libraryVersion} onPrivate={setSyncError} />}
  </>)
}
