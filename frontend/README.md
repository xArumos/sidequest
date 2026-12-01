# SideQuest frontend

The React 19 single-page app for SideQuest, built with Vite. It talks to the Express API under `/api` and holds no business rules of its own: validation, privacy and ownership checks all happen on the server.

## Run locally

Start MongoDB and the API first (see the [root README](../README.md)), then:

```bash
npm ci
npm run dev        # http://localhost:5173, proxies /api to http://localhost:5000
```

Optional settings go in `frontend/.env.local` (see `.env.example`):

| Variable | Purpose |
| --- | --- |
| `VITE_GOOGLE_CLIENT_ID` | Public Google web client ID. When empty, Vite reuses `GOOGLE_CLIENT_ID` from the root `.env`. |
| `VITE_API_BASE_URL` | API origin when it isn't served under the same origin. Empty means same-origin `/api`. |
| `API_PROXY_TARGET` | Where the dev server proxies `/api`. Never exposed to the browser. |

Restart Vite after changing them, and keep the server's `FRONTEND_ORIGIN` set to the address you open in the browser so the session cookie works.

## Structure

```
src/
  main.jsx          mounts <App/> inside the router
  App.jsx           auth state, the shared library (wishlist/backlog/ratings) and the routes; most pages live here
  pages/            larger pages: developer dashboard, follower lists, Steam library, community guidelines
  components/       reusable pieces: game cards, rating input, review form, Steam widgets, dialogs, layout
  services/         API client (api.js), auth calls (auth.js) and data-loading hooks
  utils/            small pure helpers for games, reviews and Steam data
  test/setup.js     Vitest + Testing Library setup
e2e/real/           Playwright specs against the real API (see the root README)
```

## Pages

| Route | Page |
| --- | --- |
| `/` | Landing page; signed-in users also see the activity feed |
| `/login`, `/register` | Password and Google sign-in |
| `/games`, `/games/:gameId` | Catalog search, filters and sorting; game details with ratings and reviews |
| `/rankings` | Top-rated games that meet the minimum rating count |
| `/profile`, `/profile/edit` | Your profile, history and privacy settings |
| `/wishlist`, `/backlog` | Your lists |
| `/users/:userId` (+ `/followers`, `/following`) | Another player's public profile and follows |
| `/steam` | Linked Steam library and achievements |
| `/dev` | Review dashboard for approved developers |
| `/admin` | Developer access requests (admins only) |

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run build` / `npm run preview` | Production build to `dist/` and a local preview of it |
| `npm run lint` | oxlint |
| `npm test` / `npm run test:watch` | Component tests (Vitest, jsdom, React Testing Library) |
| `npm run test:coverage` | Component tests with V8 coverage |
| `npm run test:e2e` | Playwright against the real API and an in-memory MongoDB |
| `npm run test:e2e:install` | Install the pinned Chromium for Playwright (once) |

Tests sit next to the code they cover as `*.test.jsx`. The Sprint 1 frontend test plan and results are in [docs/testing](docs/testing/FRONTEND_TESTING_GUIDE.md); the project-wide test cases are in [docs/test-cases.md](../docs/test-cases.md).
