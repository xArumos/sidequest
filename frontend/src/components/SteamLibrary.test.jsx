import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { api } from '../services/api'
import SteamLibrary from './SteamLibrary'

vi.mock('../services/api', async () => ({
  api: (await import('../test/apiMock')).createApiMock(),
}))

const syncedAt = '2026-11-29T18:30:00.000Z'
const portal = {
  appId: 400, name: 'Portal', playtimeMinutes: 750, lastPlayedAt: '2026-11-20T10:00:00.000Z',
  iconUrl: 'https://media.steampowered.com/steamcommunity/public/images/apps/400/icon.jpg',
  gameId: 'game-portal', matchMethod: 'appId', fetchedAt: syncedAt,
}
const obscure = {
  appId: 999, name: 'Obscure Indie', playtimeMinutes: 0, lastPlayedAt: null, iconUrl: '',
  gameId: null, matchMethod: null, fetchedAt: syncedAt,
}

function libraryPage(games, { page = 1, pages = 1, total = games.length } = {}) {
  return { games, total, page, pages, syncedAt }
}

function steamError(status, code, message, extra = {}) {
  return Object.assign(new Error(message), { status, code, details: { code, message, ...extra } })
}

function visit(props = {}) {
  const view = render(<MemoryRouter><SteamLibrary {...props} /></MemoryRouter>)
  return { user: userEvent.setup(), ...view }
}

async function openAchievements(user, name) {
  const toggle = await screen.findByRole('button', { name: `Show achievements for ${name}` })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  return document.getElementById(toggle.getAttribute('aria-controls'))
}

beforeEach(() => vi.resetAllMocks())

it('[PBI-24] lists synced games with playtime and last played, linking matched games', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([portal, obscure]))
  visit()
  const items = await screen.findAllByRole('listitem')
  expect(items).toHaveLength(2)
  expect(within(items[0]).getByRole('link', { name: 'Portal' })).toHaveAttribute('href', '/games/game-portal')
  expect(items[0]).toHaveTextContent('12.5 hrs played')
  expect(items[0]).toHaveTextContent('Last played')
  expect(within(items[1]).queryByRole('link')).toBeNull()
  expect(items[1]).toHaveTextContent('Obscure Indie')
  expect(items[1]).toHaveTextContent('Not played')
  expect(screen.getByText(/2 games · Last synced/)).toBeInTheDocument()
  expect(api.steamLibrary).toHaveBeenCalledWith({ page: 1, sort: 'playtime', unmatched: false }, expect.any(AbortSignal))
})

it('[PBI-24] shows an empty state that points at Sync library', async () => {
  visit()
  expect(await screen.findByText('No games yet — press Sync library.')).toBeInTheDocument()
})

it('[PBI-24] re-fetches when the sort or unmatched filter changes', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([portal]))
  const { user } = visit()
  await screen.findByText('Portal')
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Recently played')
  await waitFor(() => expect(api.steamLibrary).toHaveBeenLastCalledWith({ page: 1, sort: 'recent', unmatched: false }, expect.any(AbortSignal)))
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Name')
  await waitFor(() => expect(api.steamLibrary).toHaveBeenLastCalledWith({ page: 1, sort: 'name', unmatched: false }, expect.any(AbortSignal)))
  await user.click(screen.getByRole('checkbox', { name: 'Only games not in the SideQuest catalog' }))
  await waitFor(() => expect(api.steamLibrary).toHaveBeenLastCalledWith({ page: 1, sort: 'name', unmatched: true }, expect.any(AbortSignal)))
})

it('[PBI-24] pages through the library', async () => {
  api.steamLibrary
    .mockResolvedValueOnce(libraryPage([portal], { page: 1, pages: 2, total: 2 }))
    .mockResolvedValueOnce(libraryPage([obscure], { page: 2, pages: 2, total: 2 }))
  const { user } = visit()
  await screen.findByText('Portal')
  expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(await screen.findByText('Obscure Indie')).toBeInTheDocument()
  expect(api.steamLibrary).toHaveBeenLastCalledWith({ page: 2, sort: 'playtime', unmatched: false }, expect.any(AbortSignal))
  expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
})

it('[PBI-24] returns to the first page when a new sync bumps the version', async () => {
  api.steamLibrary
    .mockResolvedValueOnce(libraryPage([portal], { page: 1, pages: 2, total: 2 }))
    .mockResolvedValueOnce(libraryPage([obscure], { page: 2, pages: 2, total: 2 }))
    .mockResolvedValue(libraryPage([portal], { page: 1, pages: 2, total: 2 }))
  const { user, rerender } = visit()
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  await screen.findByText('Obscure Indie')
  rerender(<MemoryRouter><SteamLibrary version={1} /></MemoryRouter>)
  await waitFor(() => expect(api.steamLibrary).toHaveBeenLastCalledWith({ page: 1, sort: 'playtime', unmatched: false }, expect.any(AbortSignal)))
  expect(await screen.findByText('Portal')).toBeInTheDocument()
})

it('[PBI-24] lazily loads achievement counts and the list for one game', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([portal, obscure]))
  api.steamAchievements.mockResolvedValue({
    appId: 400, unlocked: 1, total: 2, hasAchievements: true, fetchedAt: syncedAt, stale: false,
    achievements: [
      { apiName: 'ACH_WAKE', name: 'Wake Up Call', description: 'Survive the first test.', iconUrl: 'https://cdn.example.test/wake.jpg', hidden: false, unlocked: true, unlockedAt: '2026-11-01T00:00:00.000Z' },
      { apiName: 'ACH_CAKE', name: 'The Cake', description: 'Find the cake.', iconUrl: 'https://cdn.example.test/cake-gray.jpg', hidden: false, unlocked: false, unlockedAt: null },
    ],
  })
  const { user } = visit()
  await screen.findByText('Portal')
  expect(api.steamAchievements).not.toHaveBeenCalled()
  const panel = await openAchievements(user, 'Portal')
  expect(api.steamAchievements).toHaveBeenCalledWith(400, expect.any(AbortSignal))
  expect(await within(panel).findByText('1 / 2 unlocked')).toBeInTheDocument()
  const achievements = within(panel).getAllByRole('listitem')
  expect(achievements[0]).toHaveTextContent('Wake Up Call')
  expect(achievements[0]).toHaveTextContent('Survive the first test.')
  expect(achievements[0]).toHaveTextContent('Unlocked')
  expect(achievements[1]).toHaveTextContent('Locked')
  await user.click(screen.getByRole('button', { name: 'Hide achievements for Portal' }))
  expect(panel).not.toBeVisible()
})

it('[#56] says when a game has no achievements', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([obscure]))
  api.steamAchievements.mockResolvedValue({ appId: 999, unlocked: 0, total: 0, hasAchievements: false, achievements: [], fetchedAt: syncedAt, stale: false })
  const { user } = visit()
  const panel = await openAchievements(user, 'Obscure Indie')
  expect(await within(panel).findByText('No achievements for this game.')).toBeInTheDocument()
  expect(within(panel).queryByText(/unlocked/)).toBeNull()
})

it('[#56] renders achievements without icons or descriptions', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([portal]))
  api.steamAchievements.mockResolvedValue({
    appId: 400, unlocked: 1, total: 3, hasAchievements: true, fetchedAt: syncedAt, stale: false,
    achievements: [{ apiName: 'ACH_RAW', name: 'ACH_RAW', description: '', iconUrl: '', hidden: false, unlocked: true, unlockedAt: null }],
  })
  const { user } = visit()
  const panel = await openAchievements(user, 'Portal')
  expect(await within(panel).findByText('1 / 3 unlocked')).toBeInTheDocument()
  const [item] = within(panel).getAllByRole('listitem')
  expect(item).toHaveTextContent('ACH_RAW')
  expect(item.querySelector('img')).toBeNull()
  expect(within(panel).getByText('Steam did not send details for the locked achievements.')).toBeInTheDocument()
})

it('[#57] warns that cached achievements may be out of date but still shows them', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([portal]))
  api.steamAchievements.mockResolvedValue({
    appId: 400, unlocked: 1, total: 1, hasAchievements: true, fetchedAt: '2026-11-28T09:15:00.000Z', stale: true,
    achievements: [{ apiName: 'ACH_WAKE', name: 'Wake Up Call', description: '', iconUrl: '', hidden: false, unlocked: true, unlockedAt: null }],
  })
  const { user } = visit()
  const panel = await openAchievements(user, 'Portal')
  expect(await within(panel).findByRole('note')).toHaveTextContent(/^Steam data may be out of date \(last updated .*2026.*\)\.$/)
  expect(within(panel).getByText('1 / 1 unlocked')).toBeInTheDocument()
  expect(within(panel).getByText('Wake Up Call')).toBeInTheDocument()
})

it('[#57] shows the stale note on the library when the response is stale', async () => {
  api.steamLibrary.mockResolvedValue({ ...libraryPage([portal]), stale: true })
  visit()
  expect(await screen.findByRole('note')).toHaveTextContent('Steam data may be out of date (last updated')
  expect(screen.getByText('Portal')).toBeInTheDocument()
})

it('[TC-STEAM-04] keeps a Steam outage inside the library panel with a retry', async () => {
  api.steamLibrary.mockRejectedValueOnce(steamError(503, 'STEAM_UNAVAILABLE', 'Steam features are not configured.'))
  const { user } = visit()
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Steam is unavailable right now. Try again later.')
  expect(screen.getByRole('heading', { name: 'Steam library' })).toBeInTheDocument()
  api.steamLibrary.mockResolvedValueOnce(libraryPage([portal]))
  await user.click(within(alert).getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Portal')).toBeInTheDocument()
})

it('[TC-STEAM-04] shows an achievements outage only in that game row', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([portal, obscure]))
  api.steamAchievements.mockRejectedValue(steamError(503, 'STEAM_UNAVAILABLE', 'Steam is unavailable right now.'))
  const { user } = visit()
  const panel = await openAchievements(user, 'Portal')
  expect(await within(panel).findByRole('alert')).toHaveTextContent('Steam is unavailable right now. Try again later.')
  expect(screen.getByText('Obscure Indie')).toBeInTheDocument()
})

it('[TC-STEAM-04] explains a game that is no longer in the synced library', async () => {
  api.steamLibrary.mockResolvedValue(libraryPage([portal]))
  api.steamAchievements.mockRejectedValue(steamError(404, 'STEAM_GAME_NOT_OWNED', 'This game is not in your synced Steam library.'))
  const { user } = visit()
  const panel = await openAchievements(user, 'Portal')
  expect(await within(panel).findByRole('alert')).toHaveTextContent('no longer in your synced library')
})

it('[#55] hands a private-profile error to the Steam panel instead of an error box', async () => {
  const error = steamError(403, 'STEAM_PROFILE_PRIVATE', 'Your Steam game details are private.', { privacy: 'gameDetails' })
  api.steamLibrary.mockRejectedValue(error)
  const onPrivate = vi.fn()
  visit({ onPrivate })
  expect(await screen.findByText(/Your Steam library is hidden/)).toBeInTheDocument()
  expect(onPrivate).toHaveBeenCalledWith(error)
  expect(screen.queryByRole('alert')).toBeNull()
})
