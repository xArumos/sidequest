import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { api } from '../services/api'
import FollowSummary from './FollowSummary'

vi.mock('../services/api', async () => ({
  api: (await import('../test/apiMock')).createApiMock(),
}))

const person = { id: 'u2', displayName: 'Other Player', followerCount: 3, followingCount: 1, isFollowing: false }

function show(props) {
  render(<MemoryRouter><FollowSummary person={person} isAuthenticated {...props} /></MemoryRouter>)
  return userEvent.setup()
}

function deferred() {
  let resolve, reject
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

beforeEach(() => vi.resetAllMocks())

it('[TC-FRIEND-01] shows counts that link to the follower and following lists', () => {
  show()
  expect(screen.getByRole('link', { name: '3 followers' })).toHaveAttribute('href', '/users/u2/followers')
  expect(screen.getByRole('link', { name: '1 following' })).toHaveAttribute('href', '/users/u2/following')
})

it('[TC-FRIEND-01] follows optimistically and keeps the server count', async () => {
  const request = deferred()
  api.follow.mockReturnValue(request.promise)
  const user = show()
  await user.click(screen.getByRole('button', { name: 'Follow' }))
  expect(api.follow).toHaveBeenCalledWith('u2')
  expect(screen.getByRole('link', { name: '4 followers' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Unfollow' })).toBeDisabled()
  request.resolve({ isFollowing: true, followerCount: 7 })
  expect(await screen.findByRole('link', { name: '7 followers' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Unfollow' })).toHaveAttribute('aria-pressed', 'true')
})

it('[TC-FRIEND-01] unfollows a followed player', async () => {
  api.unfollow.mockResolvedValue({ isFollowing: false, followerCount: 0 })
  render(<MemoryRouter><FollowSummary person={{ ...person, isFollowing: true, followerCount: 1 }} isAuthenticated /></MemoryRouter>)
  await userEvent.click(screen.getByRole('button', { name: 'Unfollow' }))
  expect(api.unfollow).toHaveBeenCalledWith('u2')
  expect(await screen.findByRole('button', { name: 'Follow' })).toBeEnabled()
  expect(screen.getByRole('link', { name: '0 followers' })).toBeInTheDocument()
})

it('[TC-FRIEND-01] rolls back the count and reports a failed follow', async () => {
  api.follow.mockRejectedValue(new Error('Please sign in.'))
  const user = show()
  await user.click(screen.getByRole('button', { name: 'Follow' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in.')
  expect(screen.getByRole('link', { name: '3 followers' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Follow' })).toBeEnabled()
})

it('[TC-FRIEND-01] asks signed-out visitors to sign in instead of showing the button', () => {
  show({ isAuthenticated: false })
  expect(screen.getByRole('link', { name: 'Sign in to follow' })).toHaveAttribute('href', '/login')
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})

it('[TC-FRIEND-01] hides the button on your own profile', () => {
  show({ isSelf: true })
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: '3 followers' })).toBeInTheDocument()
})
