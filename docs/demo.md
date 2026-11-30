# Final demo script (#86)

A walkthrough of the Sprint 1 and Sprint 2 features on seeded data, in about 15 minutes. Fill in the **Presenter** column before the demo. Each section lists what to click and what the audience should see.

Some steps rely on features in open pull requests (December 2026):
- follow buttons and lists: #134;
- the Steam persona, progress bar, history badges and the Steam page: the Steam UI PRs;
- developer filters kept in the URL: the developer-filters PR.

If one hasn't merged by the demo, skip that part and describe it instead.

## Before the demo (30 minutes ahead)

1. Pull `main` and install: `npm ci` in `database/`, `server/` and `frontend/`.
2. Reset the demo data: `MONGODB_DB_NAME=sidequest_demo npm run seed:demo --prefix server -- --from sidequest_dev`. This copies the full catalog; without `--from` you get 24 games.
3. Start it:
   - Hosted: `bash scripts/demo_up.sh` (https://sidequest.arumos.dev, setup in [deploy.md](deploy.md)).
   - Local only: `bash scripts/demo_up.sh --no-tunnel` (http://127.0.0.1:5050).
4. Open two browser windows:
   - a normal window signed in as `alex_demo`;
   - a private window, used later for the stranger and the developer.
5. Every demo account uses the password `sidequest-demo-password`. The accounts are listed in [server/README.md](../server/README.md#demo-data).
6. Steam isn't seeded. If you'll show it live, check the presenter's Steam account still links (Profile → Connect Steam) and sync once, so achievements are cached.

## Sprint 1: rate, review, discover, track

| # | Presenter | Steps | What to point out |
|---|---|---|---|
| 1 | | Open the home page signed out. Click **Join now**, then go back and **Log in** as `alex_demo`. | Password and Google sign-in; sessions survive a refresh. |
| 2 | | **Games**: search "hades", then filter by genre and platform and sort by Highest rated. Clear the filters. | Search, combined filters, the empty state. |
| 3 | | Open **Hades**. Show the average and count, the reviews, and the cover. | Aggregates come from stored ratings. |
| 4 | | Rate a game alex hasn't rated (e.g. **Outer Wilds**) 4 stars with a short review. Show the average and count change. Edit it to 5, then delete the review. | PBI-05 to PBI-10: create, edit, delete own review; the average updates. |
| 5 | | **Rankings**: show the minimum-rating threshold note. | Games need 3 ratings to be ranked. |
| 6 | | From a game card, add one game to the **Wishlist** and another to the **Backlog**. Open both pages, and remove one. | One status per game; moving between lists. |
| 7 | | Open **sam_demo**'s profile (from a review or the feed). Show the history and the wishlist. | alex follows sam, so sam's followers-only wishlist is visible. |
| 8 | | **Log out.** | Protected pages redirect to sign-in. |

## Sprint 2: social, privacy, Steam, developers

| # | Presenter | Steps | What to point out |
|---|---|---|---|
| 9 | | Sign in as `alex_demo`. The home page shows **From players you follow**. | The activity feed (#91). |
| 10 | | Open **casey_demo**, then **Follow** them. The follower count goes up. Open **Followers** and **Following**. | One-way follows (PBI-30); the counts and lists are public. |
| 11 | | In the private window, sign in as `casey_demo` and open **jordan_demo**: "Only followers can see this player's activity." Back as alex (a follower), jordan's activity is visible. Open **riley_demo**: private, but riley's reviews still appear on game pages. | Privacy controls (PBI-29, PBI-31). |
| 12 | | As alex: **Profile → Edit profile**. Show the activity and wishlist visibility selectors and save one. | Owners choose public, followers, or private. |
| 13 | | **Profile → Steam**: Connect Steam (or show it already linked with the persona name and avatar). **Sync library**. Open the Steam library, sort by playtime, and expand a game's achievements. | PBI-23 to PBI-27: OpenID linking, library sync, achievement matching. |
| 14 | | Open a synced game's page and show **Steam achievements: N / M** beside your rating. Show the history row badge and use **Add to backlog** on the Steam page. | Achievements beside ratings (PBI-26); quick-log from the library (#90). |
| 15 | | In the private window, sign in as `devon_demo` (an approved developer of Celeste). Open **Developer reviews** (`/dev`). Filter by rating 1–2 and show the URL keeps the filters. Show morgan's removed spam review and its reason. Remove another review with a reason. | PBI-32 and PBI-33: the developer dashboard, filters and moderation. |
| 16 | | Sign in as `alex_demo` (admin) → **Admin**. Approve or reject **sam_demo**'s pending Stardew Valley developer request. | Developer access is approved, not self-granted. |

## Wrap-up (1 minute)

- Testing:
  - unit, integration and component suites in CI;
  - Playwright end-to-end tests against the real API;
  - automated accessibility scans.
- The regression results are in [test-cases.md](test-cases.md).
- What's next: the open items in GitHub issues.

## Fallbacks

| Problem | What to do |
|---|---|
| Steam is down or slow | The library and achievements come from the cache with a "may be out of date" note. If nothing is cached, skip steps 13–14 and describe them, or show the screenshots in `frontend/docs/testing/artifacts/` if present. |
| Steam profile game details are private | The page explains how to make them public. Show that message as the error-handling feature, then move on. |
| Google sign-in fails (hosted origin not authorized, popup blocked) | Use password sign-in. Every demo account is a password account. |
| The tunnel or Wi-Fi is down | Run `bash scripts/demo_down.sh && bash scripts/demo_up.sh --no-tunnel` and present from http://127.0.0.1:5050 on the presenting laptop. |
| Data got messy during a rehearsal | Rerun the seed command (step 2 above). It resets the demo database only. |
| The API won't start | Check `.demo/api.log`. The usual causes are MongoDB not running (`docker compose up -d`) or `SESSION_SECRET` missing from `.env`. |

## Dry run checklist

- [ ] The seed ran, and `alex_demo` can sign in at the demo URL.
- [ ] Every step above works in order, with both windows.
- [ ] Steam links and syncs for the presenter's account, or the fallback is agreed.
- [ ] Google sign-in works on the hosted URL, or the team has agreed to use password sign-in.
- [ ] Presenters are assigned and know their steps.
- [ ] `bash scripts/demo_down.sh` after the rehearsal and after the demo.
