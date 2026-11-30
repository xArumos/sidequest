import { formatDate } from '../utils/games'
import { formatDateTime, secureUrl } from '../utils/steam'

// Shared by the Steam library rows and the game page's progress bar (#52).

// Cached Steam data is still shown when Steam can't refresh it (#57).
export function StaleNote({ fetchedAt }) {
  const updated = formatDateTime(fetchedAt)
  return <p className="steam-stale" role="note">
    Steam data may be out of date{updated && ` (last updated ${updated})`}.
  </p>
}

// Achievements as returned by the Steam achievement routes, with their icons.
export function AchievementList({ achievements }) {
  if (!achievements.length) return null
  return <ul className="steam-achievements">
    {achievements.map(achievement => {
      const icon = secureUrl(achievement.iconUrl)
      return <li key={achievement.apiName} className={achievement.unlocked ? 'unlocked' : 'locked'}>
        {icon
          ? <img src={icon} width="32" height="32" alt="" loading="lazy" referrerPolicy="no-referrer" />
          : <span className="steam-icon-placeholder" aria-hidden="true" />}
        <div>
          <strong>{achievement.name || achievement.apiName}</strong>
          {achievement.description && <span className="steam-achievement-description">{achievement.description}</span>}
          <span className="steam-achievement-state">
            {achievement.unlocked
              ? `Unlocked${achievement.unlockedAt ? ` ${formatDate(achievement.unlockedAt)}` : ''}`
              : 'Locked'}
          </span>
        </div>
      </li>
    })}
  </ul>
}
