import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'

// Follower and following counts for a profile, with a Follow/Unfollow button
// (PBI-30, #62). The follow updates optimistically and rolls back on error.
export default function FollowSummary({ person, isAuthenticated, isSelf }) {
  const [state, setState] = useState({ isFollowing: Boolean(person.isFollowing), followerCount: person.followerCount ?? 0 })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function toggle() {
    if (pending) return
    const previous = state
    const following = !previous.isFollowing
    setPending(true)
    setError('')
    setState({ isFollowing: following, followerCount: Math.max(0, previous.followerCount + (following ? 1 : -1)) })
    try {
      const result = await (following ? api.follow(person.id) : api.unfollow(person.id))
      setState({ isFollowing: result.isFollowing, followerCount: result.followerCount })
    } catch (caught) {
      setState(previous)
      setError(caught.message || 'Could not update the follow. Try again.')
    } finally {
      setPending(false)
    }
  }

  const followers = state.followerCount
  return (
    <div className="follow-summary">
      <p className="subtle-text">
        <Link to={`/users/${person.id}/followers`}>{followers} {followers === 1 ? 'follower' : 'followers'}</Link>
        {' · '}
        <Link to={`/users/${person.id}/following`}>{person.followingCount ?? 0} following</Link>
      </p>
      {!isSelf && (isAuthenticated
        ? <button type="button" className={state.isFollowing ? 'secondary-button' : 'primary-button'}
          aria-pressed={state.isFollowing} disabled={pending} onClick={toggle}>
          {state.isFollowing ? 'Unfollow' : 'Follow'}
        </button>
        : <Link to="/login" className="secondary-button">Sign in to follow</Link>)}
      {error && <p role="alert" className="form-error">{error}</p>}
    </div>
  )
}
