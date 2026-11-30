import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import App from '../App'
import AccountTypePrompt from './AccountTypePrompt'
import { auth, ApiError } from '../services/auth'
import { api } from '../services/api'

vi.mock('../services/auth', async importOriginal => ({
  ...await importOriginal(), auth: { me: vi.fn(), login: vi.fn(), logout: vi.fn() },
}))
vi.mock('../services/api', async () => ({ api: (await import('../test/apiMock')).createApiMock() }))
vi.mock('./GoogleSignIn', () => ({ default: () => null }))

const account = { id: 'user-1', displayName: 'Synthetic Player', email: 'player@example.test', avatarUrl: '', admin: false }
const pending = { ...account, role: 'regular', accountTypePending: true }

beforeEach(() => {
  vi.clearAllMocks()
})

function prompt() {
  const onChosen = vi.fn()
  render(<AccountTypePrompt onChosen={onChosen} />)
  return onChosen
}
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Continue' }))

describe('AccountTypePrompt (#118)', () => {
  it('defaults to Regular User and saves it without a certification', async () => {
    const onChosen = prompt()
    expect(screen.getByRole('radio', { name: 'Regular User' })).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /I certify/ })).not.toBeInTheDocument()
    await submit()
    expect(api.chooseAccountType).toHaveBeenCalledWith({ role: 'regular', developerCertification: undefined })
    expect(onChosen).toHaveBeenCalledWith(expect.objectContaining({ role: 'regular', accountTypePending: false }))
  })

  it('requires the certification before choosing Game Developer', async () => {
    const onChosen = prompt()
    await userEvent.click(screen.getByRole('radio', { name: 'Game Developer' }))
    expect(screen.getByText(/not independently verified/)).toBeInTheDocument()
    await submit()
    expect(screen.getByRole('alert')).toHaveTextContent('Confirm the developer certification')
    expect(api.chooseAccountType).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('checkbox', { name: /I certify/ }))
    await submit()
    expect(api.chooseAccountType).toHaveBeenCalledWith({ role: 'developer', developerCertification: true })
    expect(onChosen).toHaveBeenCalledWith(expect.objectContaining({ role: 'developer' }))
  })

  it('shows a server error and keeps the choice open', async () => {
    api.chooseAccountType.mockRejectedValueOnce(new ApiError('Confirm that you are a developer.', 400, 'CERTIFICATION_REQUIRED'))
    const onChosen = prompt()
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm that you are a developer.')
    expect(onChosen).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
  })

  it('loads the saved account when the choice was already made', async () => {
    api.chooseAccountType.mockRejectedValueOnce(new ApiError('Already chosen.', 409, 'ACCOUNT_TYPE_NOT_PENDING'))
    auth.me.mockResolvedValueOnce({ ...account, role: 'developer', accountTypePending: false })
    const onChosen = prompt()
    await submit()
    expect(onChosen).toHaveBeenCalledWith(expect.objectContaining({ role: 'developer', accountTypePending: false }))
  })

  it('appears in the app only while the account may choose, and closes after the choice', async () => {
    auth.me.mockResolvedValue(pending)
    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>)
    expect(await screen.findByRole('region', { name: 'Choose your account type' })).toBeInTheDocument()
    await submit()
    expect(screen.queryByRole('region', { name: 'Choose your account type' })).not.toBeInTheDocument()
  })

  it('stays hidden for accounts that are not eligible', async () => {
    auth.me.mockResolvedValue({ ...account, role: 'regular', accountTypePending: false })
    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: 'Log out' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Choose your account type' })).not.toBeInTheDocument()
  })
})
