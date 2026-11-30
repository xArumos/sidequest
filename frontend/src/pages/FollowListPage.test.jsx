import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { api } from '../services/api'
import FollowListPage from './FollowListPage'

vi.mock('../services/api', async () => ({
  api: (await import('../test/apiMock')).createApiMock(),
}))

const owner = { id: 'u2', displayName: 'Other Player', followerCount: 2, followingCount: 0, isFollowing: false }
const notFound = Object.assign(new Error('User not found.'), { status: 404, code: 'USER_NOT_FOUND' })

function visit(list) {
  render(<MemoryRouter initialEntries={[`/users/u2/${list}`]}>
    <Routes><Route path={`/users/:userId/${list}`} element={<FollowListPage list={list} />} /></Routes>
  </MemoryRouter>)
  return userEvent.setup()
}

beforeEach(() => {
  vi.resetAllMocks()
  api.user.mockResolvedValue({ user: owner })
})

it('[TC-FRIEND-01] lists followers with links to their profiles', async () => {
  api.followers.mockResolvedValue({ users: [{ id: 'u3', displayName: 'Fan One', username: 'fan1' }], total: 1, page: 1, pages: 1 })
  visit('followers')
  expect(await screen.findByRole('heading', { name: 'Followers of Other Player' })).toBeInTheDocument()
  expect(await screen.findByRole('link', { name: 'Fan One' })).toHaveAttribute('href', '/users/u3')
  expect(screen.getByText('@fan1')).toBeInTheDocument()
  expect(api.followers).toHaveBeenCalledWith('u2', { page: 1, limit: 20 }, expect.anything())
})

it('[TC-FRIEND-01] shows an empty state for each list', async () => {
  visit('following')
  expect(await screen.findByText("This player isn't following anyone yet.")).toBeInTheDocument()
  expect(api.following).toHaveBeenCalled()
  expect(api.followers).not.toHaveBeenCalled()
})

it('[TC-FRIEND-01] pages through a long list', async () => {
  api.followers
    .mockResolvedValueOnce({ users: [{ id: 'u3', displayName: 'Fan One' }], total: 21, page: 1, pages: 2 })
    .mockResolvedValueOnce({ users: [{ id: 'u4', displayName: 'Fan Two' }], total: 21, page: 2, pages: 2 })
  const user = visit('followers')
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  expect(await screen.findByRole('link', { name: 'Fan Two' })).toBeInTheDocument()
  expect(api.followers).toHaveBeenLastCalledWith('u2', { page: 2, limit: 20 }, expect.anything())
})

it('[TC-FRIEND-01] reports an unknown player', async () => {
  api.user.mockRejectedValue(notFound)
  api.followers.mockRejectedValue(notFound)
  visit('followers')
  expect(await screen.findByRole('heading', { name: /player not found/i })).toBeInTheDocument()
})
