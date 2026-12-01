// Calls to the /api/auth routes: restore the session, sign in (Google or password),
// register and log out. Every call resolves to the signed-in user, or throws ApiError.
// The session itself is an HttpOnly cookie, so nothing is stored in the browser here.

// API origin; empty means same-origin /api (the Vite proxy in dev, one server in the demo).
const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

// An error the UI can show: a readable message plus the HTTP status and API error code.
export class ApiError extends Error {
  constructor(message, status, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

// Sends one auth request with the session cookie and turns every failure (network,
// server error, malformed reply) into an ApiError with a message fit for the user.
async function request(path, options = {}) {
  let response
  try {
    response = await fetch(`${baseUrl}/api/auth/${path}`, {
      credentials: 'include',
      ...options,
      headers: { ...options.headers },
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new ApiError('Cannot reach SideQuest. Check your connection and try again.', 0)
  }
  if (response.status === 204 && path === 'logout') return null
  const result = await response.json().catch(() => null)
  if (!response.ok) {
    const code = result?.error?.code
    const message = ['AUTH_NOT_CONFIGURED', 'GOOGLE_NOT_CONFIGURED'].includes(code)
      ? 'Sign-in is temporarily unavailable. Please try again later.'
      : result?.error?.message || 'SideQuest could not complete this request.'
    throw new ApiError(message, response.status, code)
  }
  if (typeof result?.user?.id !== 'string' || !result.user.id.trim() || typeof result.user.displayName !== 'string' || typeof result.user.email !== 'string') {
    throw new ApiError('SideQuest returned an invalid account response. Please try again.', response.status)
  }
  return result.user
}

// `login` is Google sign-in (it sends Google's credential); `passwordLogin` takes
// { identifier, password }, where identifier is a username or an email.
export const auth = {
  me: (signal) => request('me', { signal }),
  login: (credential) => request('google', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }),
  }),
  passwordLogin: (credentials) => request('login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
  }),
  register: (account) => request('register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(account),
  }),
  logout: () => request('logout', { method: 'POST' }),
}
