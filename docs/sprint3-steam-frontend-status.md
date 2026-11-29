# Sprint 3 Steam frontend status

The repository points to Trello for sprint planning and supplies no board link. GitHub has no Sprint 3 milestone or matching Sprint 3 issues. The working scope below uses the existing Steam requirements, which GitHub labels **Sprint 2**, plus the Steam workflow requested for this sprint.

## Frontend checklist

| Backlog item | Status | Existing implementation and verified acceptance | Remaining acceptance and dependency |
| --- | --- | --- | --- |
| PBI-23 · Secure Steam connect/disconnect ([#38](https://github.com/xArumos/sidequest/issues/38), [#39](https://github.com/xArumos/sidequest/issues/39), [#40](https://github.com/xArumos/sidequest/issues/40)) | Partially Complete | Existing [PR #37](https://github.com/xArumos/sidequest/pull/37) uses the signed-in SideQuest session. This follow-up covers server-confirmed link status, all five callback outcomes, retry, confirmation before disconnect, and failed-disconnect recovery. The profile renders optional persona fields when the backend supplies them. | Land #37 and this follow-up. Steam backend must return a cached persona from #40 and purge Steam caches under #39. Authentication needs to handle an expired session on initiation ([#110](https://github.com/xArumos/sidequest/issues/110)). |
| PBI-24 · Retrieve owned games and achievements ([#44](https://github.com/xArumos/sidequest/issues/44), [#45](https://github.com/xArumos/sidequest/issues/45)) | Blocked | Cache models, optional key config, and Web API client are in open PRs. The linking router returns HTTP 404 for library, sync, and per-game achievements. | Backend must ship the authenticated paginated library, sync with cooldown, and per-game achievements. Then implement the frontend collection, sync feedback and timestamp, artwork and playtime, and per-game Steam data. |
| PBI-25 · Match Steam games to the SideQuest catalog ([#46](https://github.com/xArumos/sidequest/issues/46) through [#50](https://github.com/xArumos/sidequest/issues/50)) | Blocked | [PR #97](https://github.com/xArumos/sidequest/pull/97) added the index and lookup helper on main. The matcher and coverage report are in review. | The catalog/backend workstream must surface `gameId` and match status in the library response and match during sync under #49. Then link matched entries to the existing game pages. |
| PBI-26 · Achievement progress beside ratings ([#51](https://github.com/xArumos/sidequest/issues/51) through [#54](https://github.com/xArumos/sidequest/issues/54)) | Blocked | Game detail and profile history already render SideQuest ratings. The Steam router has no achievement routes. | Backend must choose and document the privacy-aware #51 contract. Then add accessible progress and an expandable list on game detail, progress on own and public profile history, and tests for linked/owned, empty, unlinked, loading, and error states. |
| PBI-27 · Handle private profiles, missing data and Steam failures ([#55](https://github.com/xArumos/sidequest/issues/55) through [#58](https://github.com/xArumos/sidequest/issues/58)) | Partially Complete | Connection errors are isolated to the Steam panel and retryable. Callback failures and disconnect errors have component coverage. | Backend must distinguish private and empty libraries, normalize missing achievements, and provide stale-cache and outage responses. Frontend still needs Game details privacy guidance, retry, no-achievement states, and a stale-data warning. The canonical `TC-STEAM-02` reference comes from #58. |
| [#90](https://github.com/xArumos/sidequest/issues/90) · Steam library page with quick-log actions | Blocked | The existing log API supports backlog and played actions. #90 is an explicitly unnumbered backlog item. | #44 and #49 must provide owned games and match status. Then add `/steam` with playtime and quick-log actions against matched SideQuest game IDs. |

## Teammate changes reviewed

- [#37](https://github.com/xArumos/sidequest/pull/37) supplies the existing profile component, session-aware API service, Steam router, User fields, and router tests. GitHub reported approved review and green checks. This follow-up targets its branch, `feat/steam-linking`.
- [#96](https://github.com/xArumos/sidequest/pull/96) adds cache models, [#98](https://github.com/xArumos/sidequest/pull/98) adds optional Web API key configuration, and [#101](https://github.com/xArumos/sidequest/pull/101) adds the Web API client. The PRs stop short of mounting the data routes.
- [#97](https://github.com/xArumos/sidequest/pull/97) is on main. [#99](https://github.com/xArumos/sidequest/pull/99) reports catalog coverage and [#100](https://github.com/xArumos/sidequest/pull/100) adds the matcher. The follow-up has no dependency on the matcher or report.
- Open profile editing, account deletion, activity privacy, API reference, E2E harness, and mobile layout work were checked for overlapping scope. Achievement progress still depends on the privacy behavior called out by #51. The stacked base is the PR #37 head. At review time the main-only changes relative to it were the database dependency bump and Steam app ID index.

## API and local configuration

| Method and route | Contract |
| --- | --- |
| `GET /api/steam` | Existing authenticated request returns `{ steamId: string \| null }`. The profile accepts optional `personaName`, `avatarUrl`, and `profileUrl` from the #40 contract, with HTTPS URLs for the avatar and profile link. |
| `POST /api/steam/connect` | Empty browser form POST with the existing session cookie and configured frontend Origin. The backend returns a 303 to Steam or the profile when already linked. |
| `GET /api/steam/callback` | Steam returns the browser to the backend through the frontend origin. The server redirects to `/profile?steam=linked\|cancelled\|failed\|expired\|in-use`. A signed-out callback goes to `/login`. The profile confirms the link with `GET /api/steam`. |
| `DELETE /api/steam` | Authenticated request with the configured frontend Origin. A 204 clears the panel after confirmation. Errors keep the linked UI visible and allow retry. |

Use the standard MongoDB and SideQuest session setup, including `SESSION_SECRET` and `FRONTEND_ORIGIN`. In local Vite development, match the configured frontend origin and use the `/api` proxy. Set `API_PROXY_TARGET` if the backend is on a non-default address. Deployments need the public frontend origin to forward `/api/steam/callback` to the API. The shared API wrapper includes session cookies on status and disconnect requests and surfaces network and HTTP errors. The Steam Web API key in #98 belongs on the server and is needed for future data routes.

## Verification

- Frontend Vitest and Testing Library — **114 passed**, including 10 Steam component cases for loading, callback results, persona display, retry, confirmation, duplicate protection, and failure.
- Playwright Chrome — **24 passed** across desktop, tablet and mobile. The Steam case checks keyboard initiation, native POST, continued SideQuest profile rendering, and layout. [Mobile screenshot](../frontend/docs/testing/artifacts/steam-account-mobile.png).
- Real Express router suite — **70 passed** with disposable MongoDB, including six Steam cases. Startup and auth integration suite — **6 passed** against disposable MongoDB.
- Additional Chrome check used the real React frontend, Vite proxy, Express and disposable MongoDB. It verified cancel, link, disconnect, and the same signed-in SideQuest user afterward. The external provider was stubbed for callback verification. A separate navigation reached Steam's real sign-in page. Live account authorization and Steam Web API retrieval still need demonstration.
- Production build passed. Lint passed with four existing warnings in `App.jsx` and `useApi.js`.

## Issue reporting and demo

Filed [#110](https://github.com/xArumos/sidequest/issues/110) for the authentication workstream after reproducing a raw JSON 401 on the native connect POST when the session ends between opening the profile and clicking Connect Steam. The other integration gaps are already tracked in the checklist.

For the complete demo, land account linking and the frontend follow-up, configure the deployment's session and origins, then verify with a real Steam test account. The library, synchronization, achievement, privacy, and mapping demo depends on the backend work listed above and its subsequent frontend integration.
