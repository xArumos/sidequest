import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { api } from '../services/api'
import SteamConnection from './SteamConnection'

vi.mock('../services/api', async () => ({
  api: (await import('../test/apiMock')).createApiMock(),
}))

const steamId = '76561198000000001'

function Location() {
  return <output aria-label="Current query">{useLocation().search}</output>
}

function visit(search = '') {
  render(<MemoryRouter initialEntries={['/profile' + search]}>
    <SteamConnection />
    <Location />
  </MemoryRouter>)
  return userEvent.setup()
}

beforeEach(() => vi.resetAllMocks())
afterEach(() => vi.restoreAllMocks())

it('[PBI-23] waits for account state and submits a native POST to begin linking', async () => {
  visit()
  expect(screen.getByText('Checking your Steam connection…')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Connect Steam' })).toBeNull()
  const button = await screen.findByRole('button', { name: 'Connect Steam' })
  const form = button.form
  expect(form).toHaveAttribute('method', 'post')
  expect(form).toHaveAttribute('action', '/api/steam/connect')
  const submit = vi.fn(event => event.preventDefault())
  form.addEventListener('submit', submit)
  await userEvent.click(button)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(button).toBeDisabled()
  expect(screen.getByText('Opening Steam sign-in…')).toBeInTheDocument()
})

it('[PBI-23] confirms a successful callback against server state and displays the returned persona', async () => {
  api.steamConnection.mockResolvedValue({
    steamId, personaName: 'Player One', avatarUrl: 'https://cdn.example.test/avatar.jpg',
    profileUrl: 'https://steamcommunity.com/id/player-one',
  })
  visit('?steam=linked')
  expect(await screen.findByText('Steam sign-in completed.')).toBeInTheDocument()
  expect(screen.getByText('Player One')).toBeInTheDocument()
  expect(screen.getByText('Steam ID ' + steamId)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'View Steam profile' })).toHaveAttribute('href', 'https://steamcommunity.com/id/player-one')
  expect(screen.getByAltText('')).toHaveAttribute('src', 'https://cdn.example.test/avatar.jpg')
})

it('[PBI-23] shows the link without a persona when the server has none, and links to the Steam page', async () => {
  // What GET /api/steam answers without STEAM_API_KEY or when GetPlayerSummaries fails.
  api.steamConnection.mockResolvedValue({ steamId, personaName: null, avatarUrl: null, profileUrl: null })
  visit()
  expect(await screen.findByText('Connected to Steam.')).toBeInTheDocument()
  expect(screen.getByText('Steam ID ' + steamId)).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'View Steam profile' })).toBeNull()
  expect(screen.queryByAltText('')).toBeNull()
  expect(screen.getByRole('link', { name: 'Log your Steam games' })).toHaveAttribute('href', '/steam')
})

it('[TC-STEAM-02] does not report success from an unconfirmed callback', async () => {
  const user = visit('?steam=linked')
  expect(await screen.findByRole('alert')).toHaveTextContent('could not confirm')
  expect(screen.queryByText('Steam sign-in completed.')).toBeNull()
  api.steamConnection.mockResolvedValue({ steamId })
  await user.click(screen.getByRole('button', { name: 'Check again' }))
  expect(await screen.findByText('Connected to Steam.')).toBeInTheDocument()
})

it.each([
  ['cancelled', 'Steam sign-in was cancelled.'],
  ['failed', 'Steam sign-in could not be verified.'],
  ['expired', 'This connection attempt expired.'],
  ['in-use', 'That Steam account is already connected to another SideQuest account.'],
])('[TC-STEAM-02] handles a %s callback and offers Connect Steam', async (result, message) => {
  visit('?steam=' + result)
  expect(screen.getByText(message, { exact: false })).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: 'Connect Steam' })).toBeEnabled()
})

it('[TC-STEAM-02] allows retry if connection status is unavailable', async () => {
  api.steamConnection.mockRejectedValueOnce(new Error('Steam is temporarily unavailable.'))
  const user = visit()
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not check your Steam connection')
  expect(screen.queryByRole('button', { name: 'Connect Steam' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: 'Connect Steam' })).toBeEnabled()
})

it('[PBI-23] confirms disconnection, prevents duplicate requests, and clears only the Steam query parameter', async () => {
  api.steamConnection.mockResolvedValue({ steamId })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  let finish
  api.disconnectSteam.mockReturnValue(new Promise(resolve => { finish = resolve }))
  const user = visit('?steam=linked&ref=profile')
  const button = await screen.findByRole('button', { name: 'Disconnect Steam' })
  await user.click(button)
  expect(confirm).toHaveBeenCalled()
  expect(api.disconnectSteam).not.toHaveBeenCalled()
  await user.click(button)
  await user.click(button)
  expect(api.disconnectSteam).toHaveBeenCalledTimes(1)
  expect(button).toBeDisabled()
  expect(screen.getByText('Disconnecting Steam…')).toBeInTheDocument()
  finish(null)
  expect(await screen.findByText('Steam account disconnected.')).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: 'Connect Steam' })).toBeEnabled()
  expect(screen.getByLabelText('Current query')).toHaveTextContent(/^\?ref=profile$/)
})

it('[TC-STEAM-02] keeps the linked account visible if disconnection fails', async () => {
  api.steamConnection.mockResolvedValue({ steamId })
  api.disconnectSteam.mockRejectedValue(new Error('Could not disconnect Steam.'))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const user = visit()
  await user.click(await screen.findByRole('button', { name: 'Disconnect Steam' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not disconnect Steam.')
  expect(screen.getByText('Steam ID ' + steamId)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Disconnect Steam' })).toBeEnabled()
})

function steamError(status, code, message, extra = {}) {
  return Object.assign(new Error(message), { status, code, details: { code, message, ...extra } })
}

async function linkedVisit() {
  api.steamConnection.mockResolvedValue({ steamId })
  const user = visit()
  return { user, sync: await screen.findByRole('button', { name: 'Sync library' }) }
}

it('[TC-STEAM-01] syncs the library, reports counts and reloads the library panel', async () => {
  let finish
  api.syncSteam.mockReturnValue(new Promise(resolve => { finish = resolve }))
  const { user, sync } = await linkedVisit()
  expect(screen.getByRole('heading', { name: 'Steam library' })).toBeInTheDocument()
  await waitFor(() => expect(api.steamLibrary).toHaveBeenCalledTimes(1))
  await user.click(sync)
  await user.click(sync)
  expect(api.syncSteam).toHaveBeenCalledTimes(1)
  expect(sync).toBeDisabled()
  finish({ syncedAt: '2026-11-30T12:00:00.000Z', gameCount: 42, matchedCount: 17 })
  expect(await screen.findByText('Synced 42 games, 17 matched.')).toHaveAttribute('aria-live', 'polite')
  expect(sync).toBeEnabled()
  await waitFor(() => expect(api.steamLibrary).toHaveBeenCalledTimes(2))
})

it('[TC-STEAM-01] explains the sync cooldown in minutes', async () => {
  api.syncSteam.mockRejectedValue(steamError(429, 'STEAM_SYNC_COOLDOWN', 'Synced recently.', { retryAfter: 241 }))
  const { user, sync } = await linkedVisit()
  await user.click(sync)
  expect(await screen.findByRole('alert')).toHaveTextContent('Synced recently — try again in 5 min.')
})

it('[#55] shows Steam privacy steps for a private profile and Try again re-runs the sync', async () => {
  api.syncSteam.mockRejectedValueOnce(steamError(403, 'STEAM_PROFILE_PRIVATE',
    'Your Steam game details are private. In Steam, open Edit Profile → Privacy Settings, set "Game details" to Public, then try again.',
    { privacy: 'gameDetails' }))
  const { user, sync } = await linkedVisit()
  await user.click(sync)
  const help = await screen.findByRole('alert')
  expect(help).toHaveTextContent('Your Steam game details are private.')
  expect(help).toHaveTextContent('Privacy Settings')
  expect(help).toHaveTextContent('Set Game details to Public')
  expect(help).toHaveTextContent('Always keep my total playtime private')
  expect(help).not.toHaveTextContent('My profile')
  expect(within(help).getByRole('link', { name: 'Open Steam privacy settings' }))
    .toHaveAttribute('href', 'https://steamcommunity.com/my/edit/settings')
  api.syncSteam.mockResolvedValueOnce({ syncedAt: '2026-11-30T12:00:00.000Z', gameCount: 1, matchedCount: 0 })
  await user.click(within(help).getByRole('button', { name: 'Try again' }))
  expect(api.syncSteam).toHaveBeenCalledTimes(2)
  expect(await screen.findByText('Synced 1 game, 0 matched.')).toBeInTheDocument()
  expect(screen.queryByText('Open Steam privacy settings')).toBeNull()
})

it('[#55] asks for a public profile too when the whole profile is private', async () => {
  api.syncSteam.mockRejectedValue(steamError(403, 'STEAM_PROFILE_PRIVATE', 'Your Steam profile is private.', { privacy: 'profile' }))
  const { user, sync } = await linkedVisit()
  await user.click(sync)
  expect(await screen.findByRole('alert')).toHaveTextContent('Set My profile to Public')
})

it('[#55] shows the privacy steps when the library is hidden by an earlier private sync', async () => {
  api.steamLibrary.mockRejectedValue(steamError(403, 'STEAM_PROFILE_PRIVATE', 'Your Steam game details are private.', { privacy: 'gameDetails' }))
  await linkedVisit()
  expect(await screen.findByRole('link', { name: 'Open Steam privacy settings' })).toBeInTheDocument()
  expect(screen.getByText(/Your Steam library is hidden/)).toBeInTheDocument()
})

it.each([
  ['an outage', steamError(503, 'STEAM_UNAVAILABLE', 'Steam is unavailable right now.')],
  ['a network failure', Object.assign(new Error('Cannot reach SideQuest.'), { status: 0 })],
])('[TC-STEAM-02] reports %s during sync without hiding the account', async (_label, error) => {
  api.syncSteam.mockRejectedValue(error)
  const { user, sync } = await linkedVisit()
  await user.click(sync)
  expect(await screen.findByText('Steam is unavailable right now. Try again later.')).toHaveAttribute('role', 'alert')
  expect(screen.getByText('Steam ID ' + steamId)).toBeInTheDocument()
  expect(sync).toBeEnabled()
})

it('[TC-STEAM-02] rechecks the connection when sync finds Steam is no longer linked', async () => {
  api.syncSteam.mockRejectedValue(steamError(409, 'STEAM_NOT_LINKED', 'Link a Steam account first.'))
  const { user, sync } = await linkedVisit()
  api.steamConnection.mockResolvedValue({ steamId: null })
  await user.click(sync)
  expect(await screen.findByRole('button', { name: 'Connect Steam' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Sync library' })).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Steam library' })).toBeNull()
})

it('[TC-STEAM-02] hides sync and the library when Steam is disabled on the server', async () => {
  api.steamConnection.mockRejectedValue(steamError(503, 'STEAM_UNAVAILABLE', 'Steam features are not configured.'))
  visit()
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not check your Steam connection')
  expect(screen.queryByRole('button', { name: 'Sync library' })).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Steam library' })).toBeNull()
  expect(api.steamLibrary).not.toHaveBeenCalled()
})

it('[PBI-24] does not offer sync or the library before Steam is linked', async () => {
  visit()
  await screen.findByRole('button', { name: 'Connect Steam' })
  expect(screen.queryByRole('button', { name: 'Sync library' })).toBeNull()
  expect(api.steamLibrary).not.toHaveBeenCalled()
})
