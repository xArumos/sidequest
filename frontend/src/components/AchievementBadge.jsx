// A compact "🏆 12/40" beside a rating in profile history (#53). Shows nothing
// without progress, or for a game that has no achievements.
export default function AchievementBadge({ progress }) {
  if (!progress?.hasAchievements) return null
  const { unlocked, total, stale } = progress
  const label = `Steam achievements: ${unlocked} of ${total} unlocked${stale ? ' (may be out of date)' : ''}`
  return <span className="achievement-badge" role="img" aria-label={label} title={label}>
    🏆 {unlocked}/{total}
  </span>
}
