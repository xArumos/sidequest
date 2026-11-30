// Display helpers shared by the Steam profile components.

export const STEAM_UNAVAILABLE_MESSAGE = 'Steam is unavailable right now. Try again later.'
export const STEAM_PRIVACY_SETTINGS_URL = 'https://steamcommunity.com/my/edit/settings'

export function secureUrl(value) {
  return typeof value === 'string' && URL.canParse(value) && new URL(value).protocol === 'https:'
    ? value
    : undefined
}

// Steam outages, rate limits and network failures all mean "try later".
export function isSteamUnavailable(error) {
  return error?.status === 0 || ['STEAM_UNAVAILABLE', 'STEAM_RATE_LIMITED'].includes(error?.code)
}

export function formatPlaytime(minutes) {
  if (!minutes) return 'Not played'
  if (minutes < 60) return `${minutes} min played`
  const hours = Math.round(minutes / 6) / 10
  return `${hours.toLocaleString()} ${hours === 1 ? 'hr' : 'hrs'} played`
}

export function formatDateTime(value) {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : ''
}

// The cooldown's `retryAfter` is in seconds; show whole minutes, at least one.
export function cooldownMinutes(error) {
  const seconds = Number(error?.details?.retryAfter)
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : 5
}
