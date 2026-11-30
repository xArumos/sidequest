import { api } from '../services/api'
import { useApi } from '../services/useApi'
import { AchievementList, StaleNote } from './SteamAchievementList'

// Steam achievement progress beside the user's rating on a game page (#52).
// `achievements` is the body of GET /api/users/:id/games/:gameId/achievements;
// when it is null (Steam not linked, game not owned, private, or unavailable)
// nothing is shown.
export default function SteamProgress({ achievements }) {
  if (!achievements) return null
  const stale = achievements.stale && <StaleNote fetchedAt={achievements.fetchedAt} />
  if (!achievements.hasAchievements) {
    return <div className="steam-progress-panel">
      <p className="subtle-text steam-progress">Steam: no achievements for this game.</p>
      {stale}
    </div>
  }
  const { unlocked, total } = achievements
  const unlockedList = (achievements.achievements ?? []).filter(achievement => achievement.unlocked)
  return <div className="steam-progress-panel">
    <progress className="steam-progress-bar" value={unlocked} max={total}
      aria-label={`Steam achievements: ${unlocked} of ${total} unlocked`} />
    <p className="steam-progress">{unlocked} / {total} achievements</p>
    {stale}
    {unlockedList.length > 0 && <details className="steam-unlocked">
      <summary>Unlocked achievements ({unlockedList.length})</summary>
      <AchievementList achievements={unlockedList} />
    </details>}
  </div>
}

// Loads and shows `userId`'s progress on `gameId`. Optional: while loading or
// after any failure it shows nothing, so a game page never breaks because of Steam.
export function UserGameSteamProgress({ userId, gameId }) {
  const steam = useApi(signal => (userId
    ? api.userGameAchievements(userId, gameId, signal)
    : Promise.resolve({ achievements: null })), [userId, gameId])
  return <SteamProgress achievements={steam.data?.achievements} />
}
