import { api } from './api'
import { useApi } from './useApi'

// Whether the signed-in user has linked Steam, for the /steam nav link (#90).
// Any failure counts as not linked; the profile's Steam panel shows the details.
export function useSteamLinked(isAuthenticated) {
  const connection = useApi(signal => (isAuthenticated
    ? api.steamConnection(signal)
    : Promise.resolve(null)), [isAuthenticated])
  return Boolean(isAuthenticated && connection.data?.steamId)
}
