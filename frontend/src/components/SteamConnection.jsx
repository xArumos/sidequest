import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { useApi } from '../services/useApi'

const messages = {
  cancelled: 'Steam sign-in was cancelled.',
  expired: 'This connection attempt expired. Start again to connect Steam.',
  failed: 'Steam sign-in could not be verified. Please try again.',
  'in-use': 'That Steam account is already connected to another SideQuest account.',
}

function secureUrl(value) {
  return typeof value === 'string' && URL.canParse(value) && new URL(value).protocol === 'https:'
    ? value
    : undefined
}

export default function SteamConnection() {
  const { data, error: statusError, loading, reload } = useApi(api.steamConnection, [])
  const [params, setParams] = useSearchParams()
  const [connecting, setConnecting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [disconnected, setDisconnected] = useState(false)
  const [error, setError] = useState('')
  const account = disconnected ? null : data
  const result = params.get('steam')
  const callbackMessage = Object.hasOwn(messages, result) ? messages[result] : ''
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

  async function disconnect() {
    if (disconnecting || !window.confirm('Disconnect Steam from your SideQuest account?')) return
    setDisconnecting(true)
    setError('')
    try {
      await api.disconnectSteam()
      setDisconnected(true)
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

  return (
    <section className="card-panel" aria-labelledby="steam-account-heading">
      <h2 id="steam-account-heading">Steam account</h2>
      <div role="status">
        {loading && 'Checking your Steam connection…'}
        {connecting && 'Opening Steam sign-in…'}
        {disconnected && !connecting && 'Steam account disconnected.'}
        {result === 'cancelled' && callbackMessage}
        {result === 'linked' && !loading && !disconnecting && account?.steamId && 'Steam sign-in completed.'}
        {disconnecting && 'Disconnecting Steam…'}
      </div>
      {statusError && <div>
        <p role="alert">Could not check your Steam connection. {statusError.message}</p>
        <button type="button" className="secondary-button" onClick={reload}>Try again</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {callbackMessage && result !== 'cancelled' && <p role="alert">{callbackMessage}</p>}
      {!loading && !statusError && (account?.steamId ? <>
        <div className="steam-persona">
          {avatarUrl && <img src={avatarUrl} width="48" height="48" alt="" referrerPolicy="no-referrer" />}
          <div>
            <p>Connected to Steam.</p>
            {account.personaName && <p>{account.personaName}</p>}
            <p>Steam ID {account.steamId}</p>
            {profileUrl && <p><a href={profileUrl} referrerPolicy="no-referrer">View Steam profile</a></p>}
          </div>
        </div>
        <button type="button" className="secondary-button" disabled={disconnecting} onClick={disconnect}>
          Disconnect Steam
        </button>
      </> : <>
        {result === 'linked' && <p role="alert">
          SideQuest could not confirm the Steam connection.{' '}
          <button type="button" className="secondary-button" onClick={reload}>Check again</button>
        </p>}
        <p>No Steam account connected.</p>
        <form method="post" action={api.steamConnectUrl} onSubmit={connect}>
          <button type="submit" className="secondary-button" disabled={connecting}>Connect Steam</button>
        </form>
      </>)}
    </section>
  )
}
