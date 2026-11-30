import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { api } from '../services/api'
import SteamPage from './SteamPage'

vi.mock('../services/api', async () => ({
  api: (await import('../test/apiMock')).createApiMock(),
}))

const steamId = '76561198000000001'
const syncedAt = '2026-11-29T18:30:00.000Z'
const portal = {
  appId: 400, name: 'Portal', playtimeMinutes: 0, lastPlayedAt: null, iconUrl: '',
  gameId: 'game-portal', matchMethod: 'appId', fetchedAt: syncedAt,
}
const hades = { ...portal, appId: 1145360, name: 'Hades', playtimeMinutes: 900, gameId: 'game-hades' }
const obscure = { ...portal, appId: 999, name: 'Obscure Indie', gameId: null, matchMethod: null }

function libraryPage(games) {
  return { games, total: games.length, page: 1, pages: 1, syncedAt }
}

// A stand-in for App's useLibrary(): statuses by game, pending writes, setStatus().
function fakeLibrary({ statuses = {}, pending = {}, setStatus = vi.fn(async () => {}) } = {}) {
  return { statuses, pending, version: 0, setStatus, forget: vi.fn() }
}

function visit(library = fakeLibrary(), onError = vi.fn()) {
  const view = render(<MemoryRouter><SteamPage library={library} onError={onError} /></MemoryRouter>)
  return { user: userEvent.setup(), library, onError, ...view }
}

beforeEach(() => {
  vi.resetAllMocks()
  api.steamConnection.mockResolvedValue({ steamId })
  api.steamLibrary.mockResolvedValue(libraryPage([hades, portal, obscure]))
})

async function rowFor(name) {
  const link = await screen.findByText(name)
  return link.closest('li')
}

it('[TC-STEAM-04] offers quick-log actions only for games in the catalog', async () => {
  visit()
  const items = await screen.findAllByRole('listitem')
  expect(items).toHaveLength(3)
  expect(within(items[0]).getByRole('button', { name: 'Mark as played: Hades' })).toBeEnabled()
  expect(within(items[0]).getByRole('button', { name: 'Add to backlog: Hades' })).toBeEnabled()
  expect(within(items[2]).queryByRole('button', { name: /Mark as played|Add to backlog/ })).toBeNull()
})

it('[TC-STEAM-04] marks a game played and adds one to the backlog through the library', async () => {
  const { user, library } = visit()
  await user.click(await screen.findByRole('button', { name: 'Mark as played: Hades' }))
  expect(library.setStatus).toHaveBeenCalledWith('game-hades', 'played')
  await user.click(screen.getByRole('button', { name: 'Add to backlog: Portal' }))
  expect(library.setStatus).toHaveBeenCalledWith('game-portal', 'backlog')
})

it('[TC-STEAM-04] shows the current status and disables actions while a write is pending', async () => {
  visit(fakeLibrary({ statuses: { 'game-hades': 'played', 'game-portal': 'backlog' }, pending: { 'game-portal': true } }))
  const hadesRow = await rowFor('Hades')
  expect(hadesRow).toHaveTextContent('Played')
  expect(within(hadesRow).getByRole('button', { name: 'Mark as played: Hades' })).toBeDisabled()
  expect(within(hadesRow).getByRole('button', { name: 'Add to backlog: Hades' })).toBeEnabled()
  const portalRow = await rowFor('Portal')
  expect(portalRow).toHaveTextContent('In your backlog')
  for (const button of within(portalRow).getAllByRole('button', { name: /Mark as played|Add to backlog/ })) expect(button).toBeDisabled()
})

it('[TC-STEAM-02] reports a failed quick-log write', async () => {
  const setStatus = vi.fn(async () => { throw new Error('Could not save.') })
  const { user, onError } = visit(fakeLibrary({ setStatus }))
  await user.click(await screen.findByRole('button', { name: 'Add to backlog: Hades' }))
  await waitFor(() => expect(onError).toHaveBeenCalledWith('Could not save.'))
})

it('[TC-STEAM-04] filters to matched games that have not been played', async () => {
  const { user } = visit()
  await screen.findAllByRole('listitem')
  api.steamLibrary.mockResolvedValue(libraryPage([portal]))
  await user.click(screen.getByRole('checkbox', { name: /Not played yet/ }))
  await waitFor(() => expect(api.steamLibrary).toHaveBeenLastCalledWith(
    { page: 1, sort: 'playtime', unmatched: false, unplayed: true }, expect.any(AbortSignal),
  ))
  expect(await screen.findAllByRole('listitem')).toHaveLength(1)
  // The two filters are exclusive.
  await user.click(screen.getByRole('checkbox', { name: /not in the SideQuest catalog/ }))
  expect(screen.getByRole('checkbox', { name: /Not played yet/ })).not.toBeChecked()
  await waitFor(() => expect(api.steamLibrary).toHaveBeenLastCalledWith(
    { page: 1, sort: 'playtime', unmatched: true }, expect.any(AbortSignal),
  ))
})

it('[TC-STEAM-04] points to the profile when Steam is not linked', async () => {
  api.steamConnection.mockResolvedValue({ steamId: null })
  visit()
  expect(await screen.findByRole('heading', { name: 'Steam is not connected' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'your profile' })).toHaveAttribute('href', '/profile')
  expect(api.steamLibrary).not.toHaveBeenCalled()
})

it('[TC-STEAM-02] explains a private Steam profile without the profile’s help panel', async () => {
  api.steamLibrary.mockRejectedValue(Object.assign(new Error('Your Steam game details are private.'), {
    status: 403, code: 'STEAM_PROFILE_PRIVATE', details: { privacy: 'gameDetails' },
  }))
  visit()
  expect(await screen.findByText(/hidden while your Steam game details are private/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'your profile' })).toHaveAttribute('href', '/profile')
})
