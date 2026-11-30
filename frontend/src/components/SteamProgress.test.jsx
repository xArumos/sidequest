import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { api } from '../services/api'
import SteamProgress, { UserGameSteamProgress } from './SteamProgress'

vi.mock('../services/api', async () => ({
  api: (await import('../test/apiMock')).createApiMock(),
}))

const fetchedAt = '2026-11-30T12:00:00.000Z'
const owned = {
  appId: '504230', unlocked: 2, total: 3, hasAchievements: true, fetchedAt, stale: false,
  achievements: [
    { apiName: 'ACH_SUMMIT', name: 'Summit', description: 'Reach the summit.', iconUrl: 'https://cdn.example.test/summit.jpg', hidden: false, unlocked: true, unlockedAt: '2026-10-02T10:00:00.000Z' },
    { apiName: 'ACH_FORSAKEN', name: 'Forsaken City', description: '', iconUrl: '', hidden: false, unlocked: true, unlockedAt: null },
    { apiName: 'ACH_FAREWELL', name: 'Farewell', description: 'Finish chapter 9.', iconUrl: 'https://cdn.example.test/farewell_gray.jpg', hidden: false, unlocked: false, unlockedAt: null },
  ],
}

beforeEach(() => vi.resetAllMocks())

it('[TC-STEAM-01] shows an accessible progress bar and the unlocked achievements with icons', async () => {
  const { container } = render(<SteamProgress achievements={owned} />)
  const bar = screen.getByRole('progressbar', { name: 'Steam achievements: 2 of 3 unlocked' })
  expect(bar).toHaveAttribute('value', '2')
  expect(bar).toHaveAttribute('max', '3')
  expect(screen.getByText('2 / 3 achievements')).toBeInTheDocument()
  expect(screen.queryByRole('note')).toBeNull()

  const summary = screen.getByText('Unlocked achievements (2)')
  const details = summary.closest('details')
  expect(details).not.toHaveAttribute('open')
  await userEvent.setup().click(summary)
  expect(details).toHaveAttribute('open')
  const items = within(details).getAllByRole('listitem')
  expect(items.map(item => item.querySelector('strong').textContent)).toEqual(['Summit', 'Forsaken City'])
  expect(items[0].querySelector('img')).toHaveAttribute('src', 'https://cdn.example.test/summit.jpg')
  expect(within(details).queryByText('Farewell')).toBeNull()
  expect(container).not.toHaveTextContent('Locked')
})

it('[TC-STEAM-01] notes stale progress and leaves out the list when nothing is unlocked', () => {
  render(<SteamProgress achievements={{ ...owned, unlocked: 0, stale: true, achievements: owned.achievements.map(a => ({ ...a, unlocked: false })) }} />)
  expect(screen.getByRole('progressbar', { name: 'Steam achievements: 0 of 3 unlocked' })).toBeInTheDocument()
  expect(screen.getByRole('note')).toHaveTextContent('Steam data may be out of date')
  expect(screen.queryByText(/Unlocked achievements/)).toBeNull()
})

it('[TC-STEAM-01] says when an owned game has no achievements', () => {
  render(<SteamProgress achievements={{ ...owned, unlocked: 0, total: 0, hasAchievements: false, achievements: [] }} />)
  expect(screen.getByText('Steam: no achievements for this game.')).toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).toBeNull()
})

it('[TC-STEAM-01] is hidden entirely when Steam is unlinked or the game is not owned', () => {
  const { container } = render(<SteamProgress achievements={null} />)
  expect(container).toBeEmptyDOMElement()
})

it('[TC-STEAM-01] loads progress for the user and game, showing nothing while loading', async () => {
  let resolve
  api.userGameAchievements.mockReturnValue(new Promise(done => { resolve = done }))
  const { container } = render(<UserGameSteamProgress userId="user-1" gameId="game-1" />)
  expect(container).toBeEmptyDOMElement()
  expect(api.userGameAchievements).toHaveBeenCalledWith('user-1', 'game-1', expect.any(AbortSignal))
  resolve({ achievements: owned })
  expect(await screen.findByRole('progressbar')).toBeInTheDocument()
})

it('[TC-STEAM-02] hides progress when the call fails or Steam is unavailable', async () => {
  api.userGameAchievements.mockRejectedValueOnce(Object.assign(new Error('Steam is unavailable right now.'), { status: 503 }))
  const failed = render(<UserGameSteamProgress userId="user-1" gameId="game-1" />)
  await waitFor(() => expect(api.userGameAchievements).toHaveBeenCalledTimes(1))
  expect(failed.container).toBeEmptyDOMElement()
  failed.unmount()

  api.userGameAchievements.mockResolvedValueOnce({ achievements: null, unavailable: true })
  const unavailable = render(<UserGameSteamProgress userId="user-1" gameId="game-1" />)
  await waitFor(() => expect(api.userGameAchievements).toHaveBeenCalledTimes(2))
  expect(unavailable.container).toBeEmptyDOMElement()
})

it('[TC-STEAM-01] does not call the API without a user', () => {
  const { container } = render(<UserGameSteamProgress userId={undefined} gameId="game-1" />)
  expect(container).toBeEmptyDOMElement()
  expect(api.userGameAchievements).not.toHaveBeenCalled()
})
