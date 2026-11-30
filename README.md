# SideQuest

*A way to discover and share games with friends.*

SideQuest is a social video game tracking and review site, like Letterboxd but for games. Users can rate and review games (whole stars, 1–5), track what they've played, want to play, or own but haven't played, follow other players, and control who sees their activity and wishlist. Connecting Steam syncs your library and shows your achievement progress next to your ratings. Game developers can read and moderate reviews of their own games.

This is a university software engineering course project (Section 10705, Group 1), run in Scrum across two sprints.

## Tech stack

| Layer | Tech |
|---|---|
| Database | MongoDB 8 (via Docker Compose), Mongoose |
| Backend | Node.js + Express 5, Password and Google sign-in with MongoDB-backed sessions |
| Frontend | React 19 + Vite |
| External services | IGDB (via Twitch) for the game catalog; Steam OpenID for linking and the Steam Web API for libraries and achievements (optional) |

## Architecture

```
browser ──► frontend (React, Vite) ──/api──► server (Express 5) ──► database package (Mongoose) ──► MongoDB
                                                  │
                                                  ├─► IGDB (game import script only)
                                                  └─► Steam OpenID + Web API (optional)
```

- **frontend/** is a single-page app. In development Vite serves it on :5173 and proxies `/api` to the server; for the hosted demo the server serves the production build itself, so everything is one origin.
- **server/** owns validation, sessions (stored in MongoDB), privacy checks, and every external call. Feature routers live in `server/src/` (`games.js`, `logs.js`, `users.js`, `feed.js`, `developers.js`, `admin.js`, `steam*.js`) and are mounted by `routes.js`.
- **database/** holds the connection helper, the Mongoose models, and query helpers shared by the server and its scripts.
- Steam code is isolated in `server/src/steam*.js` and is optional: without `STEAM_API_KEY` the Steam routes return `503` and everything else works.

## Prerequisites

- Node.js **22.9+** and npm
- Docker with Compose (for the local MongoDB container)

## Quick start

From the repository root:

```bash
# 1. Create your local env file (never commit .env).
#    If .env already exists, merge in any new settings instead of replacing it.
cp .env.example .env

# 2. Start MongoDB (binds to 127.0.0.1:27017)
docker compose up -d mongodb

# 3. Install the database package and verify the connection
npm ci --prefix database
npm run check --prefix database     # prints "Connected to sidequest_dev."

# 4. Install the server, prepare authentication indexes, and run the API
npm ci --prefix server
npm run migrate:auth --prefix server
npm run dev --prefix server
```

In a second terminal, run the frontend:

```bash
npm ci --prefix frontend
npm run dev --prefix frontend       # http://localhost:5173
```

The server imports the `database` package as a local npm dependency, so install both.
It waits for MongoDB before accepting requests, and Ctrl+C shuts down the HTTP server and database connection cleanly.
If Vite picks a port other than 5173, set `FRONTEND_ORIGIN` to the URL it shows and restart the server.

Set a random `SESSION_SECRET` of at least 32 bytes in the root `.env` to enable password authentication.
`GOOGLE_CLIENT_ID` additionally enables Google sign-in.
The routed frontend provides password registration/login and Google sign-in while preserving the SideQuest discovery, profile, and library UI.
See [server/README.md](server/README.md) for secret generation, the required migration for existing databases, optional Google setup, and the frontend integration contract.

Stop MongoDB with `docker compose stop mongodb` when you're done.

### Import games

The catalog comes from IGDB. Create a Twitch application at dev.twitch.tv/console, put `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` in `.env`, then run `npm run import:games --prefix server`. See [server/README.md](server/README.md) for the options; the full import (about 7,000 games with more than 20 ratings) takes seconds.

### Demo data

`npm run seed:demo --prefix server` fills a database whose name contains `demo` (for example `MONGODB_DB_NAME=sidequest_demo`) with games, seven demo players with different privacy settings, reviews, follows, and an approved developer. It refuses to touch any other database. The demo accounts and their shared password are listed in [server/README.md](server/README.md). The presenter's walkthrough is [docs/demo.md](docs/demo.md).

### Hosted demo

`bash scripts/demo_up.sh` builds the frontend, serves it and the API from one process on `127.0.0.1:5050` using the `sidequest_demo` database, and opens a Cloudflare Tunnel to https://sidequest.arumos.dev. `bash scripts/demo_down.sh` stops it. One-time setup is in [docs/deploy.md](docs/deploy.md).

## Connect Steam

Sign into SideQuest and open **Profile → Connect Steam**. Steam asks you to sign in and then returns you to SideQuest. Use **Disconnect Steam** on the same page to remove the link. Disconnecting also deletes your cached Steam library and achievements.

Account linking uses Steam OpenID and requires no Steam API key. Keep `FRONTEND_ORIGIN` set to the address you open in the browser. That origin must route `/api/steam/callback` to the API, as the Vite dev proxy does.

## Scripts

| Package | Script | What it does |
|---|---|---|
| `server/` | `npm run dev` | API with automatic restarts on file changes |
| | `npm start` | API without automatic restarts |
| | `npm test` | Unit tests (no MongoDB needed) |
| | `npm run test:integration` | Integration tests against local MongoDB |
| | `npm run e2e:server` | Test-only API on an in-memory MongoDB with seeded data (port 5055) |
| | `npm run approve:developer` | List, approve, or reject developer access requests |
| | `npm run set:admin` | Grant or revoke the admin flag on an account |
| | `npm run migrate:auth` | Prepare authentication indexes on an existing database |
| | `npm run import:games` | Import the game catalog from IGDB |
| | `npm run seed:demo` | Fill a `*demo*` database with demo players and reviews |
| | `npm run steam-coverage` | Report how many catalog games have Steam app IDs |
| `database/` | `npm run check` | Connect to MongoDB and print the database name |
| | `npm test` | Tests against an in-memory MongoDB |
| `frontend/` | `npm run dev` | Vite dev server with HMR on port 5173 |
| | `npm run build` | Production build to `frontend/dist` |
| | `npm run preview` | Serve the production build locally |
| | `npm run lint` | Lint with oxlint |
| | `npm test` / `npm run test:watch` | Component tests, once or in watch mode |
| | `npm run test:e2e` | Playwright tests against the real API and an in-memory MongoDB |
| repository root | `bash scripts/demo_up.sh` / `demo_down.sh` | Start or stop the hosted demo and its tunnel |

Run any of these from the root with `--prefix <package>`, e.g. `npm test --prefix server`.

## API overview

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | `200` while the HTTP process is running |
| GET | `/api/ready` | `200` once MongoDB answers a ping, otherwise `503` |
| POST | `/api/auth/register` | Register with username, email, and password; start a session |
| POST | `/api/auth/login` | Sign in with username or email and password |
| POST | `/api/auth/google` | Verify a Google ID token, find or create the account, start a session |
| GET | `/api/auth/me` | The signed-in user, or `401` |
| POST | `/api/auth/logout` | End the session (`204`) |
| POST / DELETE | `/api/users/:id/follow` | Follow or unfollow a user (idempotent) |
| GET | `/api/users/:id/followers`, `/api/users/:id/following` | Paginated public follower lists |
| GET / PATCH | `/api/me/activity-visibility` | Who sees your history: `public`, `followers`, or `private` |
| GET | `/api/feed` | Recent activity from users you follow, with pagination and `followingCount` even when there are no entries |

Follows are one-way.
Profile history and wishlists are checked by `server/src/visibility.js`; denied viewers get `403 ACTIVITY_PRIVATE` or `403 WISHLIST_PRIVATE`.
Reviews always appear on game pages and count toward game ratings, whatever the reviewer's activity setting.

Request limits, error formats, and auth details are in [server/README.md](server/README.md).
Every route, with its parameters, responses, and error codes, is documented in [docs/api.md](docs/api.md).

## Testing

```bash
npm test --prefix server               # unit tests, real HTTP requests, no MongoDB needed
npm run test:integration --prefix server   # needs local MongoDB running
npm test --prefix database             # in-memory MongoDB (no Docker needed)
npm test --prefix frontend             # Vitest + React Testing Library (jsdom)
```

- **server/** uses Node's built-in test runner (`node --test`). Integration tests start child server processes on temporary ports, use the `sidequest_test` database, and delete only the records they create. Set `MONGODB_TEST_URI` to point them at a different MongoDB instance.
- **database/** and **frontend/** use [Vitest](https://vitest.dev). The database tests use `mongodb-memory-server`, which downloads a `mongod` binary on the first run. Frontend tests sit next to the code as `*.test.jsx`, and database tests are under `database/tests/`.

### End-to-end tests

`npm run test:e2e --prefix frontend` runs Playwright against the whole stack with nothing mocked in the browser.
It starts `server/test/e2e/server.js` (the real app and routers on `mongodb-memory-server`, seeded from `server/test/e2e/seed.js`) on port 5055 and the Vite dev server on port 4175, which proxies `/api` to it.
Install dependencies in `database/`, `server/`, and `frontend/` first, then run `npm run test:e2e:install --prefix frontend` once to install Chromium with the pinned Playwright version.
No local MongoDB or `.env` is needed.

- Seed data, including the test users' passwords, lives only in `server/test/e2e/seed.js`. Specs import it, so extend it there.
- Google sign-in is stubbed at the server boundary: the test server accepts the credential `google:<name>`. Add stubs for other third-party services (for example Steam) to `boundaries` in `server/test/e2e/server.js`.
- Specs live in `frontend/e2e/real/` and share one database per run, so each spec should write with its own seeded user and game.

**CI:** GitHub Actions (`.github/workflows/ci.yml`) runs `npm ci`, lint, tests, and build for every package in its matrix, on every pull request and on pushes to `main`. When you add a package, add it to the matrix. A separate `e2e` job runs the end-to-end suite and uploads the Playwright report when it fails.

## Repository layout

```
server/              Express API, operator scripts (server/scripts/), tests
database/            Mongoose connection helper, models, shared queries, `npm run check`
frontend/            Vite + React client, component tests, Playwright specs (frontend/e2e/)
docs/                API reference, test cases, decisions, demo script, deployment, audits
scripts/             Hosted-demo and Cloudflare Tunnel scripts
compose.yaml         Local MongoDB container
.env.example         Environment variable names and local defaults
```

## Environment variables

Server and database scripts load the root `.env` if it exists. Variables already set in your shell take precedence.

| Variable | Default | Purpose |
|---|---|---|
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/sidequest_dev` | MongoDB connection string |
| `MONGODB_DB_NAME` | `sidequest_dev` | Database name |
| `HOST` | `127.0.0.1` | HTTP bind address; use `0.0.0.0` inside a container |
| `PORT` | `5000` | HTTP port; pick another if 5000 is taken |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | Browser origin allowed by CORS, with no trailing slash |
| `GOOGLE_CLIENT_ID` | *(empty)* | Optional Google OAuth web client ID; enables Google sign-in |
| `SESSION_SECRET` | *(empty)* | Random session signing secret, at least 32 bytes; enables password authentication |
| `NODE_ENV` | *(empty)* | `production` makes session cookies `Secure` (HTTPS only) |
| `RANKING_MIN_COUNT` | `3` | Ratings a game needs before it appears in the rankings |
| `WRITE_RATE_LIMIT_MAX`, `WRITE_RATE_LIMIT_WINDOW_MINUTES` | `300`, `15` | Shared limit on non-GET `/api` requests per account or IP |
| `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | *(empty)* | IGDB credentials, used only by `npm run import:games` |
| `STEAM_API_KEY` | *(empty)* | Steam Web API key; enables library sync and achievements |
| `SERVE_FRONTEND_DIR` | *(empty)* | Serve a built frontend from this folder on the API's origin (hosted demo) |
| `TRUST_PROXY` | *(empty)* | `loopback` trusts `X-Forwarded-*` from a proxy on the same machine, such as cloudflared |
| `MONGODB_TEST_URI` | local MongoDB | MongoDB used by `npm run test:integration` |
| `VITE_API_BASE_URL` | *(empty)* | Frontend: API origin when it isn't proxied under the same origin |
| `VITE_GOOGLE_CLIENT_ID` | `GOOGLE_CLIENT_ID` | Frontend: Google client ID, if it differs from the server's |
| `API_PROXY_TARGET` | `http://localhost:5000` | Frontend: where the Vite dev server proxies `/api` |

Never commit `.env` or put secret values in docs, issues, or chat.

## Contributing

- Branch off `main` using `feature/...`, `fix/...`, `docs/...`, or `ci/...`, keep commits small, and open a pull request. Don't push directly to `main`.
- Validate and sanitize all input on the server, and never commit secrets.
- Sprint planning and the product backlog live in Trello.

## License

GPL-3.0. See [LICENSE](LICENSE).
