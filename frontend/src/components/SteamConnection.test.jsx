import { render, screen } from '@testing-library/react'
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
