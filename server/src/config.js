// Server configuration, read once at startup from environment variables (the root
// .env is loaded by `node --env-file-if-exists`). Bad values stop startup with a clear
// message instead of failing later. Optional features (auth, Steam) are off when unset.
const path = require('node:path');

// Validates the environment and returns the config object used by index.js.
function readConfig(env = process.env) {
  const portText = env.PORT ?? '5000';
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  const frontendOrigin = env.FRONTEND_ORIGIN ?? 'http://localhost:5173';
  let origin;
  try {
    origin = new URL(frontendOrigin);
  } catch {
    throw new Error('FRONTEND_ORIGIN must be an HTTP or HTTPS origin.');
  }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== frontendOrigin) {
    throw new Error('FRONTEND_ORIGIN must be an HTTP or HTTPS origin without a path.');
  }

  const host = env.HOST ?? '127.0.0.1';
  if (!host.trim()) throw new Error('HOST must not be empty.');
  const googleClientId = env.GOOGLE_CLIENT_ID || '';
  const sessionSecret = env.SESSION_SECRET || '';
  let auth = null;
  if (googleClientId || sessionSecret) {
    if (googleClientId && !/^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(googleClientId)) {
      throw new Error('GOOGLE_CLIENT_ID must be a Google OAuth web client ID.');
    }
    if (Buffer.byteLength(sessionSecret) < 32) {
      throw new Error('SESSION_SECRET must contain at least 32 bytes of random data.');
    }
    auth = { googleClientId, sessionSecret, secureCookies: env.NODE_ENV === 'production' };
  }
  const minText = env.RANKING_MIN_COUNT ?? '3';
  const rankingMinCount = Number(minText);
  if (!/^\d+$/.test(minText) || rankingMinCount < 1) {
    throw new Error('RANKING_MIN_COUNT must be a positive whole number.');
  }
  const writeRateLimit = {
    limit: positiveInteger(env, 'WRITE_RATE_LIMIT_MAX', '300'),
    windowMs: positiveInteger(env, 'WRITE_RATE_LIMIT_WINDOW_MINUTES', '15') * 60 * 1000,
  };
  return {
    port, host, frontendOrigin, auth, rankingMinCount, writeRateLimit, steam: readSteamConfig(env), ...readHostingConfig(env),
  };
}

// Optional same-origin hosting for the demo tunnel (#94): SERVE_FRONTEND_DIR serves a
// built frontend (relative paths resolve from the server folder), and TRUST_PROXY=loopback
// trusts X-Forwarded-* from cloudflared on this machine, so secure cookies and per-IP
// rate limits see the real HTTPS client. Both keys are left out when unset.
function readHostingConfig(env) {
  const hosting = {};
  const dir = (env.SERVE_FRONTEND_DIR || '').trim();
  if (dir) hosting.frontendDir = path.resolve(__dirname, '..', dir);
  const trust = (env.TRUST_PROXY || '').trim();
  if (trust) {
    if (trust !== 'loopback') throw new Error('TRUST_PROXY must be "loopback" or unset.');
    hosting.trustProxy = trust;
  }
  return hosting;
}

// Reads a whole number >= 1 from the environment, or the fallback when unset.
function positiveInteger(env, name, fallback) {
  const text = env[name] ?? fallback;
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive whole number.`);
  }
  return value;
}

// Steam is optional: without STEAM_API_KEY the Steam routes answer 503 and the
// rest of the API runs normally. The key is non-enumerable so logging or
// serializing the config can never reveal it.
function readSteamConfig(env) {
  const apiKey = (env.STEAM_API_KEY || '').trim();
  const steam = { enabled: apiKey !== '' };
  Object.defineProperty(steam, 'apiKey', { value: apiKey, enumerable: false });
  return steam;
}

module.exports = { readConfig };
