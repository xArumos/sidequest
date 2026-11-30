import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import LoadState from '../components/LoadState'
import Pager from '../components/Pager'
import { api } from '../services/api'
import { useApi } from '../services/useApi'

const PAGE_SIZE = 20
const LISTS = {
  followers: { title: 'Followers', load: api.followers, empty: 'No one follows this player yet.' },
  following: { title: 'Following', load: api.following, empty: "This player isn't following anyone yet." },
}

// Who follows a player, or whom they follow (PBI-30, #63). Both lists are public.
export default function FollowListPage({ list }) {
  const { userId } = useParams()
  const [page, setPage] = useState(1)
  const { title, load, empty } = LISTS[list]
  const profile = useApi(signal => api.user(userId, signal), [userId])
  const people = useApi(signal => load(userId, { page, limit: PAGE_SIZE }, signal), [userId, page, load])

  if (profile.error?.status === 404 || profile.error?.status === 400) {
    return <section className="content-section empty-state card-panel"><h1>Player not found</h1>
      <p>That profile doesn&apos;t exist.</p><Link className="text-link" to="/games">Browse games</Link></section>
  }
  const name = profile.data?.user.displayName
  return <section className="content-section">
    <div className="section-header-inline">
      <h1>{name ? `${title} of ${name}` : title}</h1>
      <p className="subtle-text"><Link to={`/users/${userId}`}>Back to profile</Link></p>
    </div>
    <LoadState loading={people.loading && !people.data} error={people.error} onRetry={people.reload}>
      {people.data?.users.length
        ? <ul className="card-panel follow-list">
          {people.data.users.map(person => <li key={person.id}>
            <Link to={`/users/${person.id}`}>{person.displayName}</Link>
            {person.username && <span className="subtle-text"> @{person.username}</span>}
          </li>)}
        </ul>
        : <div className="empty-state card-panel"><p>{empty}</p></div>}
      <Pager page={page} pages={people.data?.pages} onPage={setPage} />
    </LoadState>
  </section>
}
