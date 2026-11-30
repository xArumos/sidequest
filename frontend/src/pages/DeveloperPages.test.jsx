import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import { vi } from 'vitest'
import App from '../App'
import { auth, ApiError } from '../services/auth'
import { api } from '../services/api'

vi.mock('../services/auth', async importOriginal => ({
  ...await importOriginal(), auth: { me: vi.fn(), login: vi.fn(), logout: vi.fn() },
}))
vi.mock('../services/api', async () => ({ api: (await import('../test/apiMock')).createApiMock() }))
vi.mock('../components/GoogleSignIn', () => ({ default: () => null }))

const user = { id: 'user-1', displayName: 'Synthetic Player', email: 'player@example.test', avatarUrl: '', admin: false }
const celeste = {
  id: 'a'.repeat(24), title: 'Celeste', slug: 'celeste', coverUrl: '', genres: ['Platform'], platforms: ['PC'],
  releaseDate: null, ratingAvg: 4.5, ratingCount: 4, summary: '', reviewCount: 1,
}
const review = {
  id: 'r1', rating: 1, text: 'Spam link.', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
  user: { id: 'u2', displayName: 'Spammer', username: null, avatarUrl: '' }, game: { id: celeste.id, title: 'Celeste' },
}
const lastCall = mock => mock.mock.calls.at(-1)[0]
// Shows the router's current query string and how the app got there.
function Probe() {
  return <output data-testid="probe" data-search={useLocation().search} data-navigation={useNavigationType()} hidden />
}
const probe = () => screen.getByTestId('probe')
const location = () => ({ search: probe().dataset.search })
function visit(path) {
  render(<MemoryRouter initialEntries={[path]}><App /><Probe /></MemoryRouter>)
}
beforeEach(() => {
  vi.resetAllMocks()
  auth.me.mockResolvedValue(user)
  api.game.mockResolvedValue({ game: celeste })
})

describe('game page developer access (TC-DEV-01)', () => {
  it('requests developer access with a justification and shows the pending state', async () => {
    api.requestDeveloperAccess.mockResolvedValue({ request: { id: 'd1', status: 'pending' } })
    visit(`/games/${celeste.id}`)
    await userEvent.click(await screen.findByRole('button', { name: 'Request developer access' }))
    const justification = screen.getByRole('textbox', { name: /how did you work/i })
    expect(justification).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Tell us how you worked on this game.')
    expect(justification).toHaveAccessibleDescription('Tell us how you worked on this game.')
    expect(api.requestDeveloperAccess).not.toHaveBeenCalled()

    api.myDeveloperRequest.mockResolvedValue({ request: { id: 'd1', status: 'pending', requestedAt: '2026-11-01T12:00:00.000Z' } })
    await userEvent.type(justification, '  Level designer.  ')
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }))
    expect(api.requestDeveloperAccess).toHaveBeenCalledWith(celeste.id, 'Level designer.')
    expect(await screen.findByText(/developer access requested on .*waiting for approval/i)).toBeInTheDocument()
  })

  it('links approved developers to their reviews', async () => {
    api.myDeveloperRequest.mockResolvedValue({ request: { id: 'd1', status: 'approved' } })
    visit(`/games/${celeste.id}`)
    expect(await screen.findByRole('link', { name: 'Open developer reviews' })).toHaveAttribute('href', `/dev?gameId=${celeste.id}`)
  })

  it('does not offer developer access to signed-out visitors', async () => {
    auth.me.mockRejectedValue(new ApiError('Please sign in.', 401))
    visit(`/games/${celeste.id}`)
    await screen.findByRole('heading', { name: 'Celeste' })
    expect(screen.queryByRole('button', { name: 'Request developer access' })).not.toBeInTheDocument()
    expect(api.myDeveloperRequest).not.toHaveBeenCalled()
  })

  it('shows the author their removed review with the reason and no edit form', async () => {
    api.myLog.mockResolvedValue({ log: { id: 'log-1', game: celeste.id, rating: 1, text: 'Spam link.', status: null,
      removed: { at: '2026-11-02T00:00:00.000Z', reason: 'Off-topic advertising.' } } })
    visit(`/games/${celeste.id}`)
    expect(await screen.findByText(/a developer removed this review/i)).toHaveTextContent('Reason: Off-topic advertising.')
    expect(screen.queryByRole('button', { name: /submit review/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /delete my review/i })).toBeInTheDocument()
  })

  it('shows the author the removal reason in their profile history', async () => {
    api.myLogs.mockResolvedValue({ logs: [{ ...review, removed: { reason: 'Off-topic advertising.' } }], pages: 1 })
    visit('/profile')
    expect(await screen.findByText(/a developer removed this review/i)).toHaveTextContent('Reason: Off-topic advertising.')
  })
})

describe('developer reviews page (TC-DEV-02, TC-DEV-03)', () => {
  beforeEach(() => {
    api.devGames.mockResolvedValue({ games: [celeste, { ...celeste, id: 'b'.repeat(24), title: 'Hades' }] })
    api.devReviews.mockResolvedValue({ reviews: [review], total: 1, page: 1, pages: 1 })
  })

  it('starts from the game in the link and sends filter changes to the API', async () => {
    visit(`/dev?gameId=${celeste.id}`)
    expect(await screen.findByText('Spam link.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Developer' })).toHaveAttribute('href', '/dev')
    expect(lastCall(api.devReviews)).toMatchObject({ gameId: celeste.id, sort: 'newest', page: 1, limit: 20 })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Minimum rating' }), '2')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort reviews' }), 'lowest')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Written text' }), 'true')
    await waitFor(() => expect(lastCall(api.devReviews)).toMatchObject({ minRating: '2', sort: 'lowest', hasText: 'true' }))

    const calls = api.devReviews.mock.calls.length
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Maximum rating' }), '1')
    expect(await screen.findByRole('alert')).toHaveTextContent('minimum rating must not be above the maximum')
    expect(api.devReviews.mock.calls.length).toBe(calls)

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(lastCall(api.devReviews)).toMatchObject({ gameId: '', minRating: '', maxRating: '', sort: 'newest' }))
  })

  it('writes every filter and the page to the URL without adding history entries (#75)', async () => {
    api.devReviews.mockResolvedValue({ reviews: [review], total: 30, page: 1, pages: 2 })
    visit('/dev')
    await screen.findByText('Spam link.')
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Game' }), celeste.id)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort reviews' }), 'highest')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Minimum rating' }), '2')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Maximum rating' }), '4')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Written text' }), 'false')
    await userEvent.type(screen.getByLabelText('From'), '2026-01-01')
    await userEvent.type(screen.getByLabelText('To'), '2026-06-30')
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    const params = new URLSearchParams(location().search)
    expect(Object.fromEntries(params)).toEqual({ gameId: celeste.id, sort: 'highest', minRating: '2', maxRating: '4',
      hasText: 'false', from: '2026-01-01', to: '2026-06-30', page: '2' })
    expect(lastCall(api.devReviews)).toMatchObject({ gameId: celeste.id, sort: 'highest', minRating: '2', maxRating: '4',
      hasText: 'false', from: '2026-01-01', to: '2026-06-30', page: 2 })
    // Edits replace the current history entry instead of pushing new ones.
    expect(probe().dataset.navigation).toBe('REPLACE')

    // Changing a filter returns to the first page.
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort reviews' }), 'oldest')
    expect(new URLSearchParams(location().search).get('page')).toBeNull()
  })

  it('restores filters from a deep link and validates them (#75)', async () => {
    visit(`/dev?gameId=${celeste.id}&sort=lowest&minRating=3&hasText=true&from=2026-02-01&to=2026-03-01&page=3&junk=1`)
    expect(await screen.findByText('Spam link.')).toBeInTheDocument()
    expect(lastCall(api.devReviews)).toMatchObject({ gameId: celeste.id, sort: 'lowest', minRating: '3', maxRating: '',
      hasText: 'true', from: '2026-02-01', to: '2026-03-01', page: 3 })
    expect(screen.getByRole('combobox', { name: 'Game' })).toHaveValue(celeste.id)
    expect(screen.getByRole('combobox', { name: 'Sort reviews' })).toHaveValue('lowest')
    expect(screen.getByRole('combobox', { name: 'Minimum rating' })).toHaveValue('3')
    expect(screen.getByRole('combobox', { name: 'Written text' })).toHaveValue('true')
    expect(screen.getByLabelText('From')).toHaveValue('2026-02-01')
    expect(screen.getByLabelText('To')).toHaveValue('2026-03-01')
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
  })

  it('ignores values the controls cannot show and keeps date validation from the URL (#75)', async () => {
    visit('/dev?sort=sideways&minRating=9&hasText=maybe&from=2026-05-01&to=2026-04-01&page=-2')
    expect(await screen.findByRole('alert')).toHaveTextContent('start date must not be after the end date')
    expect(api.devReviews).not.toHaveBeenCalled()
    expect(screen.getByRole('combobox', { name: 'Sort reviews' })).toHaveValue('newest')
    expect(screen.getByRole('combobox', { name: 'Minimum rating' })).toHaveValue('')
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(lastCall(api.devReviews)).toMatchObject({ sort: 'newest', from: '', to: '', page: 1 }))
    expect(location().search).toBe('')
  })

  it('clears filters from the empty results state (#75)', async () => {
    api.devReviews.mockResolvedValue({ reviews: [], total: 0, page: 1, pages: 0 })
    visit('/dev?minRating=5&hasText=true')
    expect(await screen.findByText('No reviews match these filters.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear all filters' }))
    await waitFor(() => expect(location().search).toBe(''))
    // The button is gone, so focus moves to the first filter instead of the page body.
    expect(screen.getByRole('combobox', { name: 'Game' })).toHaveFocus()
    expect(lastCall(api.devReviews)).toMatchObject({ minRating: '', hasText: '' })
    expect(screen.queryByRole('button', { name: /clear (all )?filters/i })).not.toBeInTheDocument()
    expect(screen.getByText('No reviews match these filters.')).toBeInTheDocument()
  })

  it('removes a review with a reason and reloads the list', async () => {
    api.removeReview.mockResolvedValue({ review: { id: 'r1' } })
    visit('/dev')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove review by Spammer' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Remove review by Spammer' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Remove review by Spammer' }))
    const reason = screen.getByRole('textbox', { name: /reason for removal/i })
    const form = reason.closest('form')
    expect(reason).toHaveFocus()
    await userEvent.click(within(form).getByRole('button', { name: 'Remove review' }))
    expect(await within(form).findByRole('alert')).toHaveTextContent('Give a reason')
    expect(reason).toHaveAccessibleDescription('Give a reason for removing this review.')

    api.devReviews.mockResolvedValue({ reviews: [], total: 0, page: 1, pages: 0 })
    await userEvent.type(reason, 'Spam.')
    await userEvent.click(within(form).getByRole('button', { name: 'Remove review' }))
    expect(api.removeReview).toHaveBeenCalledWith('r1', 'Spam.')
    const removed = await screen.findByText('Review removed.')
    expect(removed.closest('[role="status"]')).toHaveFocus()
    expect(await screen.findByText('No reviews match these filters.')).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort reviews' }), 'oldest')
    expect(screen.queryByText('Review removed.')).not.toBeInTheDocument()
  })

  it('explains how to get access when the user develops no games', async () => {
    api.devGames.mockResolvedValue({ games: [] })
    visit('/dev')
    expect(await screen.findByRole('heading', { name: 'No developer access yet' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Developer' })).not.toBeInTheDocument()
  })
})

describe('admin page (#93)', () => {
  const request = {
    id: 'd1', status: 'pending', justification: 'Lead designer.', requestedAt: '2026-11-01T00:00:00.000Z', decidedAt: null,
    decidedBy: null, user: { id: 'u3', displayName: 'Dana', username: null, avatarUrl: '' }, game: { id: celeste.id, title: 'Celeste' },
  }

  it('is hidden from users who are not admins', async () => {
    visit('/admin')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument()
    expect(api.developerRequests).not.toHaveBeenCalled()
  })

  it('lets admins approve pending requests', async () => {
    auth.me.mockResolvedValue({ ...user, admin: true })
    api.developerRequests.mockResolvedValue({ requests: [request], total: 1, page: 1, pages: 1 })
    api.decideDeveloperRequest.mockResolvedValue({ request: { ...request, status: 'approved' } })
    visit('/admin')
    expect(await screen.findByText('Lead designer.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')
    api.developerRequests.mockResolvedValue({ requests: [], total: 0, page: 1, pages: 0 })
    await userEvent.click(screen.getByRole('button', { name: 'Approve Dana for Celeste' }))
    expect(api.decideDeveloperRequest).toHaveBeenCalledWith('d1', 'approve')
    const approved = await screen.findByText('Developer access approved.')
    expect(approved.closest('[role="status"]')).toHaveFocus()
    expect(await screen.findByText('No pending developer requests.')).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Request status' }), 'all')
    await waitFor(() => expect(lastCall(api.developerRequests)).toMatchObject({ status: 'all', page: 1 }))
    expect(screen.queryByText('Developer access approved.')).not.toBeInTheDocument()
  })
})
