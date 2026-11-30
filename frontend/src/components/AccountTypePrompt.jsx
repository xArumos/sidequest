import { useId, useState } from 'react'
import { api } from '../services/api'
import { auth } from '../services/auth'
import './AccountTypePrompt.css'

const DISCLAIMER = 'Developer status is self-declared and is not independently verified by SideQuest.'

// Saves the choice and resolves to the updated account. A 409 means the choice was
// already made, e.g. in another tab, so the saved account is loaded instead.
async function save(role) {
  try {
    const result = await api.chooseAccountType({ role, developerCertification: role === 'developer' || undefined })
    if (typeof result?.user?.id !== 'string') throw new Error('SideQuest returned an invalid account response. Please try again.')
    return result.user
  } catch (error) {
    if (error.status !== 409) throw error
    return auth.me()
  }
}

// Shown after a new Google account's first sign-in while the server reports
// `accountTypePending` (#118). The server accepts one choice; `onChosen` receives the
// updated account, whose `role` the rest of the app reads.
export default function AccountTypePrompt({ onChosen }) {
  const [role, setRole] = useState('regular')
  const [certified, setCertified] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useId()
  const errorId = useId()

  function pick(value) {
    setRole(value)
    setError('')
  }

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (role === 'developer' && !certified) {
      setError('Confirm the developer certification to continue.')
      return
    }
    setBusy(true)
    setError('')
    try {
      onChosen(await save(role))
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="card-panel account-type-prompt" aria-labelledby={heading}>
    <h2 id={heading}>Choose your account type</h2>
    <p className="subtle-text">You can choose once. Regular users rate, review and track games. Game developers can also claim games they worked on.</p>
    <form onSubmit={submit} noValidate>
      <fieldset disabled={busy} aria-describedby={error ? errorId : undefined}>
        <legend>Account type</legend>
        <label><input type="radio" name="accountType" value="regular" checked={role === 'regular'} onChange={() => pick('regular')} /> Regular User</label>
        <label><input type="radio" name="accountType" value="developer" checked={role === 'developer'} onChange={() => pick('developer')} /> Game Developer</label>
        {role === 'developer' && <>
          <p className="subtle-text">{DISCLAIMER}</p>
          <label><input type="checkbox" name="developerCertification" required checked={certified}
            onChange={event => { setCertified(event.target.checked); setError('') }} /> I certify that I am a developer or authorized representative of the games I intend to claim.</label>
        </>}
        <button className="primary-button" type="submit">{busy ? 'Saving…' : 'Continue'}</button>
      </fieldset>
      {error && <p id={errorId} role="alert">{error}</p>}
    </form>
  </section>
}
