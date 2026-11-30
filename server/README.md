# Account authentication

SideQuest supports password accounts and Google sign-in.
Password registration collects a username, email, and password; login accepts either the username or email.
Google sign-in creates an account on its first successful login and identifies returning users by Google's stable `sub`.
Accounts are never automatically linked by email, so a Google account and a password account may share an email while remaining separate users.

Both methods use the same HttpOnly session cookie, valid for up to seven days.
Sessions live in MongoDB and survive API restarts when the session secret stays the same.
No Google passwords, access tokens, or ID tokens are stored.

## Local setup and migration

Start MongoDB and install the database and server packages as described in the root README.
Set `SESSION_SECRET` in the root `.env` to at least 32 bytes of random data.
Generate a secret with:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Keep the secret private and stable across restarts and API instances.
Never commit `.env`.
`GOOGLE_CLIENT_ID` is optional: leaving it empty enables password authentication without Google.
Leaving both settings empty keeps health checks available but returns `503 AUTH_NOT_CONFIGURED` from auth endpoints.
A Google client ID without a session secret, an invalid client ID, or a short secret prevents startup.

Before starting the API against an existing database, stop all API instances and run:

```sh
npm run migrate:auth --prefix server
npm start --prefix server
```

The migration replaces the legacy required unique `googleId` index with a partial unique index that includes only string Google IDs.
It also creates the username and password-account email indexes.
It preserves accounts and unrelated indexes, is safe to repeat, and uses the root environment's database settings.
Run it during a maintenance window with no API instances accepting writes.
A failed migration exits nonzero; correct the reported database issue and rerun before starting the API.
Startup refuses a legacy Google index and tells you to run this command.
Fresh databases receive the required indexes at startup.

Usernames are globally unique.
Emails are unique among password accounts, but Google accounts may share those emails.
Existing Google accounts keep their IDs, profile fields, and sessions.
The database schema permits exactly one authentication method per account.

## Optional Google setup

1. Create or select a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Configure Google Auth Platform branding, audience, and test users as required by the project's publishing status.
3. Create an OAuth client with application type **Web application**.
4. Add your frontend origin, normally `http://localhost:5173`, to **Authorized JavaScript origins**.
5. Set the root `GOOGLE_CLIENT_ID` and frontend `VITE_GOOGLE_CLIENT_ID` to the same client ID, then restart both servers.

The client ID ends in `.apps.googleusercontent.com`.
This Google Identity Services JavaScript callback flow does not require a client secret or redirect URI.
The backend verifies the credential through `google-auth-library` and requires a verified Google email.
Subsequent Google logins refresh only that Google account's email, display name, and avatar.

## API contract

This section covers the authentication routes; every API route is documented in [docs/api.md](../docs/api.md).
All paths below are relative to `/api/auth`.
POST requests must use JSON and include the exact configured `Origin`, including its port.
Browsers set Origin automatically; non-browser clients must supply it explicitly.
Every authentication request should use `credentials: 'include'`.

| Method and path | JSON body | Success |
| --- | --- | --- |
| `POST /register` | `{ "username": "player_1", "email": "player@example.com", "password": "a long example phrase" }`, optionally with `"role": "developer", "developerCertification": true` | `201 { user }`, creates account and session |
| `POST /login` | `{ "identifier": "player_1", "password": "a long example phrase" }` | `200 { user }`, starts a new session; identifier can also be an email |
| `POST /google` | `{ "credential": "<Google ID token>" }` | `200 { user }`, creates or finds a Google account and starts a session |
| `GET /me` | None | `200 { user }`, restores account state from the session |
| `POST /account-type` | `{ "role": "regular" }` or `{ "role": "developer", "developerCertification": true }` | `200 { user }`, a new Google account's one-time account type choice |
| `POST /logout` | `{}` | `204`, destroys the session and clears its cookie |

The account shape returned to its own holder is `{ id, username, email, displayName, avatarUrl, authMethod, admin, role, accountTypePending }`.
`authMethod` is `password` or `google`; every account has exactly one.
`admin` is only ever sent to the account holder and can only be changed with `npm run set:admin`.
`username` is `null` for Google accounts without one.
`role` is `regular` or `developer` (#117), read from the database on every response, so session restore reflects the stored value.
Registration without `role` creates a regular account, so the original body still works; `developer` requires `developerCertification: true`, which records a self-declaration, not identity verification.
`admin` is never a role: `role: "admin"` is rejected with `ROLE_NOT_ALLOWED`.
`accountTypePending` (#118) is `true` only for a Google account created on its first sign-in until it calls `POST /account-type`; it survives refreshes and new sign-ins until then.
That route updates with `findOneAndUpdate({ _id, accountTypePending: true })`, so only one choice ever applies; password accounts, returning Google accounts, and accounts that already chose get `409 ACCOUNT_TYPE_NOT_PENDING`.
Password accounts initially use their normalized username as the display name and have an empty avatar URL.
Credential hashes and Google IDs are never included in public user responses.

Registration trims and lowercases usernames and emails.
Usernames must contain 3-30 ASCII letters, digits, or underscores.
Emails must have a valid address structure and be at most 254 characters.
Passwords must contain 15-128 Unicode code points and are neither trimmed nor normalized.
Password confirmation belongs in the frontend; do not send it to the API.
Passwords are stored as salted, versioned scrypt hashes with `N=32768`, `r=8`, `p=3`, a 16-byte random salt, and a 64-byte derived key.
Verification uses timing-safe comparison, including a dummy derivation for unknown users.
Login trims and lowercases the identifier and accepts the exact password.

| Status | Code | Meaning |
| --- | --- | --- |
| `400` | `INVALID_REGISTRATION` | Invalid username, email, or password |
| `400` | `INVALID_ROLE` | `role` is not `regular` or `developer` (registration: present but invalid; account type: missing or invalid, or not JSON) |
| `400` | `ROLE_NOT_ALLOWED` | `role` is reserved for administration (`admin`) |
| `400` | `CERTIFICATION_REQUIRED` | `role` is `developer` and `developerCertification` is not `true` |
| `400` | `INVALID_LOGIN` | Missing or malformed identifier/password |
| `400` | `INVALID_CREDENTIAL` | Missing or malformed Google credential |
| `401` | `INVALID_CREDENTIALS` | Unknown password account or incorrect password; same message for both |
| `401` | `INVALID_GOOGLE_TOKEN` | Invalid Google token or unverified email |
| `401` | `UNAUTHENTICATED` | Missing, expired, tampered, or deleted-user session |
| `403` | `INVALID_ORIGIN` | Missing or incorrect Origin on a non-GET request |
| `409` | `ACCOUNT_EXISTS` | Registration username or password-account email is already taken |
| `409` | `ACCOUNT_TYPE_NOT_PENDING` | `POST /account-type` on an account that already chose or was never eligible |
| `429` | `RATE_LIMITED` | More than 30 attempts per IP per endpoint per 15 minutes, or the shared write limit below |
| `503` | `GOOGLE_NOT_CONFIGURED` | Password auth is enabled but Google is not configured |
| `503` | `AUTH_NOT_CONFIGURED` | Session secret is not configured |

Each registration/login/Google limiter is independent and held in memory per API process.
A multi-instance production deployment should use a shared limiter store.
Errors use `{ "error": { "code": "...", "message": "..." } }`.
Unexpected failures return a generic `500 INTERNAL_ERROR`.
Authentication responses use `Cache-Control: no-store`.
Session IDs rotate after registration and either login method to prevent session fixation.

## Temporary frontend and teammate handoff

The current React app includes a temporary authentication panel for manual testing.
It provides password registration with confirmation, username/email login, session restoration, account details, logout, and Google's official button when configured.
The existing rating form remains a standalone prototype.
The panel can be replaced without changing the API contract.

Copy `frontend/.env.example` to `frontend/.env` if overrides are needed.
`VITE_API_BASE_URL` defaults to `http://localhost:5000` and excludes `/api/auth`.
`VITE_GOOGLE_CLIENT_ID` is optional and must match the backend Google client ID.
Vite loads frontend environment variables from `frontend/.env`, separately from the root backend `.env`.
Restart Vite after changing them.

```js
const response = await fetch('http://localhost:5000/api/auth/login', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identifier: 'player_1', password }),
});
const result = await response.json();
if (!response.ok) throw new Error(result.error.message);
// result.user is the authenticated account.
```

Call `GET /me` on page load; `401` means the visitor is signed out.
For Google, initialize the SDK at `https://accounts.google.com/gsi/client` with the configured client ID and POST the callback's credential to `/google`.
Only the SDK callback flow is accepted, not Google's direct HTML form POST mode.
On successful logout, clear the frontend account state and call `google.accounts.id.disableAutoSelect()` if the SDK is loaded.
Logout ends the SideQuest session and does not sign the visitor out of Google.

Use `localhost` consistently for frontend and API URLs.
Mixing `localhost` and `127.0.0.1` causes cross-site cookie problems, even though the API may bind to `127.0.0.1`.
If macOS AirPlay occupies port 5000, choose another backend `PORT` and update `VITE_API_BASE_URL` to match.
If Vite selects another port, set `FRONTEND_ORIGIN` to the displayed origin and restart the API.
For example, these root commands use fixed alternative ports in two terminals:

```sh
PORT=5001 FRONTEND_ORIGIN=http://localhost:5174 npm start --prefix server
VITE_API_BASE_URL=http://localhost:5001 npm run dev --prefix frontend -- --host localhost --port 5174 --strictPort
```

`NODE_ENV=production` enables Secure cookies and requires HTTPS.
For a trusted HTTPS reverse proxy, configure Express's `trust proxy` to match that deployment before enabling production mode.
Frontend and API must be on the same site for the current `SameSite=Lax` cookie setting.

## Health checks, verification, and limits

`GET /api/health` returns `200 {"status":"ok"}` while the HTTP process is running.
`GET /api/ready` returns `200 {"status":"ready"}` after a database ping or `503 {"status":"unavailable"}` otherwise.
Readiness pings have a 1.5-second timeout and responses are not cached.
Unknown routes return JSON `404` errors; malformed JSON returns `400`, and bodies larger than 100 KB return `413`.

```sh
npm test --prefix server
npm run test:integration --prefix server
npm test --prefix frontend
npm run lint --prefix frontend
npm run build --prefix frontend
```

Integration tests require MongoDB and use `sidequest_test` unless `MONGODB_TEST_URI` supplies another URI.
They clean up their own account and session records.
Migration tests create and drop a uniquely named disposable database and verify repeatability and preservation of legacy users and unrelated indexes.
Google credentials are injected only into test app instances; the production verifier has no bypass.
A real Google browser login requires a configured OAuth client.
Email verification, password recovery and changes, account linking, and profile editing are deferred.
Emails collected by password registration are unverified contact information and must not be treated as proof of ownership.

## Security headers, Origin checks, and rate limits

Every API response carries `helmet` headers, including `Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and HSTS.
The API returns only JSON, so its own CSP never needs to allow anything.
Browsers ignore HSTS over plain HTTP, so local development is unaffected.

Every non-GET `/api` request, including routes added later, must carry the exact configured `Origin` or it receives `403 INVALID_ORIGIN`.
`test/security.test.js` enumerates every mounted state-changing route and checks this.

Besides the per-endpoint sign-in limits, all non-GET `/api` requests share one write limit.
It counts per signed-in account, or per IP for signed-out requests, and defaults to 300 requests per 15 minutes.
Tune it with `WRITE_RATE_LIMIT_MAX` and `WRITE_RATE_LIMIT_WINDOW_MINUTES`.
Exceeding it returns `429 RATE_LIMITED` with `RateLimit` and `RateLimit-Policy` headers.
For an expensive route, stack a tighter limiter from `src/security.js` on top of the shared one:

```js
const { createRateLimiter, writeKey } = require('./security');

router.post('/steam/sync', requireAuth, createRateLimiter({
  windowMs: 60 * 60 * 1000, limit: 5, keyGenerator: writeKey,
  message: 'Too many sync requests. Try again later.',
}), handler);
```

Limiter counters live in memory per API process; a multi-instance deployment should use a shared store.
The API test helper disables the write limit unless a test passes `writeRateLimit`.

### Frontend host CSP

The frontend is served separately (Vite in development, static hosting in production), so its host must send its own CSP.
The repository has no hosting configuration yet; apply this policy wherever the built `frontend/dist` is served:

```text
Content-Security-Policy: default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/ <API origin>; img-src 'self' data: https://images.igdb.com https://lh3.googleusercontent.com; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
Referrer-Policy: strict-origin-when-cross-origin
Cross-Origin-Opener-Policy: same-origin-allow-popups
```

The `accounts.google.com/gsi/` entries are what Google Identity Services needs for its script, button stylesheet, button and One Tap iframes, and credential requests.
Replace `<API origin>` with the value of `VITE_API_BASE_URL`, or drop it when the API is proxied under the same origin.
`images.igdb.com` serves game covers and `lh3.googleusercontent.com` serves Google avatars.
GIS requires a referrer, so do not use `no-referrer` on the frontend.
`same-origin-allow-popups` keeps the Google sign-in popup able to report back to the page.
Do not apply this policy to the Vite dev server, which relies on inline scripts for hot reload.

## Game catalog import (IGDB)

Games come from [IGDB](https://api-docs.igdb.com/), which uses Twitch app credentials.

1. Turn on two-factor authentication for your Twitch account, then open the [Twitch developer console](https://dev.twitch.tv/console) and register an application (OAuth redirect `http://localhost`, category "Application Integration", client type "Confidential").
2. Copy the client ID and a new client secret into `.env` as `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`.
3. With MongoDB running, import the most-rated games:

```bash
npm run import:games -- --limit 7002
```

IGDB has 7,002 games that pass the import's filter (more than 20 ratings, main versions only; counted 2026-11-29), so this imports all of them. A smaller `--limit` such as 500 is fine for a quick local setup.

Run the commands from `server/`. The importer prints the selected MongoDB database name and the final count of stored IGDB records. The homepage reads that same count from `GET /api/games/catalog-summary`. Confirm the API and import command use the same database when checking the result.

The import upserts by IGDB ID. Re-running it refreshes metadata and preserves game IDs, ratings, and relationships. If IGDB omits a cover, the import keeps the existing URL. Requests are spaced at IGDB’s four-per-second limit. Tests exercise the importer with fixtures.

To inspect or repair covers for existing games, including titles outside the popular-games import query:

```bash
npm run import:games -- --covers-only --dry-run
npm run import:games -- --covers-only
```

The first command reports how many existing IDs were checked, had cover data, had no cover data in the response, or were absent from the response. It also reports how many stored URLs differ. The second command applies only those cover changes and never inserts games. The report checks IGDB metadata. It does not test image delivery from the CDN.

### Refreshing the catalog

Re-run the same command whenever you want newer IGDB data, for example before a demo:

```bash
docker compose up -d            # from the repo root, if MongoDB isn't running
cd server
npm run import:games -- --limit 7002
npm run steam-coverage          # optional: check Steam ID coverage afterwards
```

- **How long it takes:** the import fetches 500 games per IGDB request, spaced at 4 requests per second. On 2026-11-29 the full 7,002-game import took about 12 seconds; 500 games take about 2.
- **What changes:** each game is upserted by `igdbId`. Titles, covers, genres, platforms, release dates, summaries and `steamAppIds` are refreshed from IGDB. A missing upstream cover preserves the stored cover. Ratings, reviews, logs and `ratingCount`/`ratingAvg` are never touched.
- **What doesn't change:** games are never deleted. A game that drops out of IGDB's top N stays in the catalog with its last imported data, so existing reviews keep working. Raising `--limit` adds games; lowering it removes nothing.
- **Steam matching:** after a refresh, each user's next `POST /api/steam/sync` re-matches their library, so new or corrected `steamAppIds` take effect without extra steps.

After the full 7,002-game import on 2026-11-29, `npm run steam-coverage` reported 3,744 games (53.5%) with a Steam app ID, and 1,051 of 4,768 PC games (22.0%) missing one. Most of the missing ones are older games whose Steam release is a separate IGDB entry (for example *Age of Empires II* vs. its Definitive Edition, or *Dark Souls* vs. *Prepare to Die Edition*), plus EA titles once sold only on Origin. The matcher's title fallback covers some of these.

#### How large the catalog can grow

Measured on 2026-11-29 with real IGDB data cloned to larger sizes (median times on a developer laptop):

| Games | Browse, search, rating sorts | Genre + platform filter | Steam sync matching (300-game library) |
|---|---|---|---|
| 7,002 | ~15 ms | ~8 ms | ~0.3 s |
| 20,000 | ~40 ms | ~23 ms | ~0.8 s |
| 50,000 | ~95 ms | ~42 ms | ~1.7 s |
| 100,000 | ~175 ms | ~75 ms | ~3.2 s |

Browsing and the matcher's title fallback scan the whole `games` collection, so their cost grows linearly. Loosening the import filter to about 17,000 games (more than 5 ratings) or 31,000 (any ratings) still works unchanged. Going past about 50,000 would need an index the rating sorts can use and a stored normalized title for the matcher.

## Steam Web API key

Steam features are optional. Put a key from https://steamcommunity.com/dev/apikey in the root `.env` as `STEAM_API_KEY`.
When it is empty, the API starts normally, logs that Steam is disabled, and Steam data routes return `503 STEAM_UNAVAILABLE`.
The key is never logged or included in responses.

### Steam Web API client

`src/steamApi.js` wraps the four Steam calls the app needs. Build it with `createSteamApi({ apiKey: config.steam.apiKey })`; pass the key explicitly, since it is non-enumerable on `config.steam`.
It exposes `getOwnedGames(steamId)`, `getPlayerAchievements(steamId, appId)`, `getSchemaForGame(appId)` and `getPlayerSummaries(steamIds)`, each returning normalized objects documented in JSDoc. App IDs are strings, matching `Game.steamAppIds`.
Requests time out after 5 seconds. Failures throw `SteamApiError` with a `code` (`STEAM_PROFILE_PRIVATE`, `STEAM_NO_DATA`, `STEAM_RATE_LIMITED`, `STEAM_UNAVAILABLE`, `STEAM_BAD_KEY`) and a suggested HTTP `status`; the comment at the top of the file explains how Steam's responses map to each code.
The key is sent only as the `key` query parameter and is scrubbed from every error. Tests use the `test/fixtures/steam-*.json` fixtures and never call Steam.

### Steam library routes

`src/steamLibrary.js` mounts beside the linking router at `/api/steam`. Both routes require sign-in and a configured key, and answer `409 STEAM_NOT_LINKED` until the user links Steam.

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/steam/sync` | Fetch owned games from Steam and replace the user's cached library. Then matches every cached game to the catalog (`sidequest-database/steamMatch`). Returns `{ syncedAt, gameCount, matchedCount }`. |
| GET | `/api/steam/library` | The cached library, never calling Steam. `?sort=playtime` (default), `name` or `recent`; `?page`, `?limit` (max 100); `?unmatched=1` lists only games with no catalog match; `?unplayed=1` lists only matched games with no playtime (backlog candidates for the `/steam` page, #90), and the two cannot be combined. Returns `{ games, total, page, pages, syncedAt }`; each game has `gameId` (a SideQuest game id, or `null`) and `matchMethod` (`appId`, `title`, or `null`). |
| GET | `/api/steam/achievements/:appId` | The user's progress on one game in their synced library: `{ appId, unlocked, total, hasAchievements, achievements, fetchedAt, stale }`. Each achievement has `apiName`, `name`, `description`, `iconUrl`, `hidden`, `unlocked` and `unlockedAt`. |

Each user can sync once every 5 minutes; an earlier sync answers `429 STEAM_SYNC_COOLDOWN` with `retryAfter` (seconds) and a `Retry-After` header. A private profile answers `403 STEAM_PROFILE_PRIVATE` and releases the cooldown so the user can retry after fixing it; outages and rate limits keep it. The 403 body adds `privacy`: `profile` when the whole Steam profile is private (from `GetPlayerSummaries`' `communityvisibilitystate`), or `gameDetails` when only game details are, with a `message` naming the Steam setting to change. Until a sync succeeds again, `GET /library` answers the same 403; the cached library is kept for when the user fixes it. Steam errors keep the cached library. A rejected key is logged and reported to clients as `503 STEAM_UNAVAILABLE`. Games missing from a sync are removed from the cache. Disconnecting Steam deletes the cache and the cooldown.

Achievement progress is fetched on first request and cached per user and game for an hour. Display names and icons come from Steam's schema, cached in memory per app for a day. If refreshing an expired schema fails, the old one is kept and retried after five minutes. A game without achievements answers `200` with `total: 0, hasAchievements: false`. Without a schema, only unlocked achievements are listed, by API name. A locked hidden achievement is listed as "Hidden achievement" with no description. If Steam fails (outage, rate limit or bad key) after the cache has expired, the expired data is served with `stale: true`. Without a cache, the request fails with the Steam error. The app ID must be numeric (`400 INVALID_ID`) and in the synced library (`404 STEAM_GAME_NOT_OWNED`). While the last sync found the profile private, this route answers the same `403 STEAM_PROFILE_PRIVATE` as `/library`, even from a fresh cache.

### Achievements by SideQuest game

`GET /api/users/:id/games/:gameId/achievements` (#51, PBI-26) serves the same progress keyed by SideQuest game, for game pages and profiles. It is created by `createUserAchievementsRouter` in `src/steamLibrary.js` and mounted at `/api`. It needs no sign-in, but the owner's activity visibility applies (`403 ACTIVITY_PRIVATE`, see `src/visibility.js`). The app ID comes from the owner's `SteamLibrary` row matched to `gameId` (the most played one if several match). Both achievement routes load progress through one `createSteamAchievements()` instance, built in `src/routes.js`, so they share the progress cache, the schema cache and the stale-on-failure rules.

Unlike the other Steam data routes it never answers 503, so a game page never breaks because of Steam. It answers `200 { achievements: null }` when Steam is not configured, the owner has not linked Steam, their Steam profile is private, or no synced game matches `gameId`. If Steam fails with nothing cached it answers `200 { achievements: null, unavailable: true }`. Bad ids answer `400 INVALID_ID` and an unknown user `404 USER_NOT_FOUND`. See [docs/api.md](../docs/api.md#get-apiusersidgamesgameidachievements) for the full contract.

`GET /api/users/:id/achievements?gameIds=a,b,c` (#53) is the batch form for profile history: up to 50 game ids, answering `{ achievements: { [gameId]: { unlocked, total, hasAchievements, stale? } } }`. It is served by the same router with the same visibility, link and privacy rules (the shared code is `steamOwner` and `loadProgress`), and loads at most four games at once through the shared `createSteamAchievements()`. Unmatched games and games whose progress Steam failed to give are left out, and every "nothing to show" case answers `{ achievements: {} }`. See [docs/api.md](../docs/api.md#get-apiusersidachievements).

### Steam linking and persona

`src/steam.js` links a Steam account with OpenID (`POST /api/steam/connect`, `GET /api/steam/callback`, `DELETE /api/steam`). Linking needs no API key. `GET /api/steam` answers `{ steamId: null }` when unlinked, or `{ steamId, personaName, avatarUrl, profileUrl }` (#40). The persona comes from `GetPlayerSummaries` and is cached in memory for 10 minutes per Steam ID. Without `STEAM_API_KEY`, or when the call fails, the persona fields are `null` and the request still succeeds; failures are not cached.

`POST /api/steam/connect` is a native form POST. Without a session it redirects `303` to `${frontendOrigin}/login?next=%2Fprofile` instead of answering a JSON 401, and writes nothing (#110). The app-wide Origin check (`requireSameOrigin`) still runs first, so a cross-site POST answers `403 INVALID_ORIGIN`.

## Developer access and admin tools

Every developer route needs a developer account (`role: "developer"`, #117); other accounts get `403 DEVELOPER_ROLE_REQUIRED`.
The role is read from the database on every request.
A developer account asks to become a developer of a game with `POST /api/games/:id/developer-requests`.
An admin approves or rejects the request on the frontend's `/admin` page, or from the command line:

```bash
npm run approve:developer -- --list                     # pending requests with their ids
npm run approve:developer -- --id <requestId>           # approve
npm run approve:developer -- --id <requestId> --reject  # reject or revoke
npm run set:admin -- --user <username, email, or id>    # grant admin; add --revoke to remove it
npm run set:role -- --list                              # accounts with approved game access, and their role
npm run set:role -- --user <username, email, or id> --role developer   # or --role regular
```

Game access and the account role are separate.
Accounts approved for a game before roles existed read as `regular` and are not promoted automatically, so after deploying #117 their developer routes answer `403 DEVELOPER_ROLE_REQUIRED`.
To migrate them, run `npm run set:role -- --list`, confirm each listed account really is a developer, and set the role with `--role developer`.
`set:role` changes only the role; approvals stay as they are, and `--role regular` removes developer access without revoking any approval.

Approved developers read reviews of their games under `/api/dev` and can remove a review that breaks the guidelines.
A removed review is soft-deleted: it is hidden from public reads and from the game's rating, and its author still sees it with the reason.
The developer review list accepts `gameId`, `minRating`, `maxRating`, `from`, `to`, `hasText`, `sort` (`newest`, `oldest`, `highest`, `lowest`), `page`, and `limit`.
`from` and `to` take `YYYY-MM-DD` (a whole UTC day) or an ISO 8601 date and time with a time zone, and both ends are inclusive.
Invalid parameters return `400 INVALID_QUERY` with every problem in `error.fields`, for example `{ "maxRating": "maxRating must be at least minRating." }`.

## Demo data

`npm run seed:demo` fills a separate demo database with realistic, repeatable data for presentations (#85):

```bash
docker compose up -d                                                      # from the repo root
cd server
MONGODB_DB_NAME=sidequest_demo npm run seed:demo                          # 24 built-in games
MONGODB_DB_NAME=sidequest_demo npm run seed:demo -- --from sidequest_dev  # or copy the full catalog
MONGODB_DB_NAME=sidequest_demo npm run dev                                # point the API at it
```

A variable set on the command line wins over the same one in `.env`, so `.env` can keep `sidequest_dev`.

- **Guard:** the script refuses to run unless the database name contains `demo` (any case). It checks `MONGODB_DB_NAME` before connecting, and the live connection's name before the first write. Without `MONGODB_DB_NAME` it would target `sidequest_dev`, so it exits with an error.
- **Idempotent:** each run deletes and re-inserts users, games, reviews, follows, developer requests, and cached Steam libraries and achievements in the demo database, so running it again resets the demo. Sessions are left alone; old cookies just stop matching a user.
- **Games:** by default, 24 well-known games (Portal 2, Hades, Celeste, Elden Ring, Baldur's Gate III, …) with their IGDB ids, covers, genres, platforms, release dates, and real Steam app IDs. `--from <db>` instead copies the `games` collection of another database on the same server (read-only; nothing is written to the source) and resets the copied ratings. Demo reviews attach to the built-in titles by Steam app ID, then by title.
- **Data:** 55 ratings (44 with written reviews), 12 wishlist and 7 backlog entries, 14 follows, two developer accounts (`role: "developer"`), one approved developer, one pending developer request for the admin queue, and one review removed by that developer. Twelve games have at least 3 ratings (the default `RANKING_MIN_COUNT`), so Top Rated is full; Slay the Spire, Half-Life 2, Red Dead Redemption 2 and a few others have only one or two ratings and stay off it, which shows the threshold.

Every account is a password account with the throwaway password `sidequest-demo-password` (demo database only; never reuse it). Sign in with the username:

| Username | Role | Activity | Wishlist | Notes |
|---|---|---|---|---|
| `alex_demo` | admin | public | public | Follows sam, jordan, devon. Use `/admin` to decide sam's pending request. |
| `sam_demo` | developer account | public | followers | Pending developer request for Stardew Valley. |
| `jordan_demo` | player | followers | followers | Followed by alex and sam but not casey: alex sees the activity, casey is told it is followers-only. |
| `riley_demo` | player | private | private | Reviews still show on game pages. |
| `casey_demo` | player | public | private | Follows alex and sam. |
| `devon_demo` | developer account, approved for Celeste | public | public | `/dev` lists Celeste's reviews; removed morgan's spam review. |
| `morgan_demo` | player | followers | public | Author of the removed review, which they still see marked as removed. |

Password sign-in needs `SESSION_SECRET` (see [Local setup and migration](#local-setup-and-migration)). Steam is not seeded; link a real Steam account during the demo to show it.

## Account deletion

`DELETE /api/users/me` permanently deletes the signed-in account (#92).
It needs a session and the exact `Origin`, like every write.
The JSON body re-confirms the account holder's identity:

| Account | Body | Missing or malformed | Wrong |
| --- | --- | --- | --- |
| Password | `{ "password": "<current password>" }` | `400 PASSWORD_REQUIRED` | `403 INVALID_PASSWORD` |
| Google | `{ "confirm": "<username or email>" }` (trimmed, case-insensitive) | `400 CONFIRMATION_REQUIRED` | `403 CONFIRMATION_MISMATCH` |

Success returns `204` and clears the session cookie.
Without a session, or when the session's account no longer exists, it returns `401 UNAUTHENTICATED`, so repeating the request is harmless.
Besides the shared write limit, each account gets 10 attempts per 15 minutes, which slows password guessing from a stolen session.

What is deleted, in this order (`deleteAccount` in `database/accounts.js`):

1. Every session of the account, on all devices, so no other session can write new data during the deletion.
   Production matches the serialized `userId` in connect-mongo's `sessions` collection; tests and the e2e server scan the MemoryStore (`createSessionRevoker` in `src/session.js`).
2. The games the account reviewed are saved on the account (`pendingRatingGames`) before any review is deleted.
3. Follows in both directions, developer mappings, and the cached Steam library and achievements (`ACCOUNT_CLEANUP_STEPS`).
4. The account's reviews, including ratings, text, and wishlist, backlog, and play statuses.
5. The rating average and count of every saved game, recalculated with `recalculateGameRating`.
6. The account itself, last.

MongoDB transactions need a replica set, which local development does not run, so the steps are ordered to be safe to retry instead.
Every step deletes by user id, and the account is deleted last, so a failure partway leaves the account in place with nothing pointing to a missing user.
Signing in again and repeating the request finishes the deletion and still recalculates every saved game.

References held by other accounts' records are kept as audit history and may point to a deleted account.
`GameDeveloper.decidedBy` is the admin who decided a request; `null` already means the command-line script decided it, so it is not cleared.
`Review.removedBy` is the developer who removed a review, and a review the deleted account removed stays removed.
Nothing populates either field.

When a new collection stores per-user data, add a step to `ACCOUNT_CLEANUP_STEPS` in `database/accounts.js`.
