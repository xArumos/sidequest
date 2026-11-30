# SideQuest Test Cases

A reference list of the test cases SideQuest should pass, mapped to the backlog PBIs. Cases **TC-RATE-01 through TC-STEAM-02** come from the Mod 9 test case template (`Mod9_SoftwareTests - TEST CASE TEMPLATE.csv`). The cases under [Proposed additional cases](#proposed-additional-cases) fill gaps that the template doesn't cover.

Each case is written as a manual/end-to-end scenario. The **Automate as** line shows where the same behavior should be covered in code:

- **Unit:** a single function or component in isolation. Vitest, with React Testing Library for the frontend.
- **Integration:** an API route plus the database, using `mongodb-memory-server` (never the dev DB).
- **E2E:** the full browser flow. Run it manually from this document until an E2E tool is chosen.

## Test accounts

Real credentials stay in the team's CSV and are not copied into this repo. The cases use these placeholders:

| Placeholder | Role |
|---|---|
| `tester1` | Regular user |
| `tester2` | Second regular user (friends, ownership, privacy) |
| `devtester` | Registered game developer for one game in the catalog |
| `steam-public` | Steam account with a public profile and achievements |
| `steam-private` | Steam account with Game Details set to Private |

## Coverage summary

Types: **P** = positive, **N** = negative, **B** = boundary, **E** = error/exception.

| ID | Title | PBIs | Types | Source |
|---|---|---|---|---|
| [TC-RATE-01](#tc-rate-01-post-a-rating-and-review) | Post a rating and review | 05, 06, 07, 09, 11 | P | Template |
| [TC-LOGIN-01](#tc-login-01-log-in-and-view-profile) | Log in and view profile | 01, 03, 19, 22 | P | Template |
| [TC-SORT-01](#tc-sort-01-sort-and-filter-by-category-and-rating) | Sort and filter by category and rating | 12, 14, 15 | P | Template |
| [TC-USRDATA-01](#tc-usrdata-01-add-and-remove-wishlist-games) | Add and remove wishlist games | 17, 18, 19 | P | Template |
| [TC-USRDATA-02](#tc-usrdata-02-add-and-remove-backlog-games) | Add and remove backlog games | 20, 21, 22 | P | Template |
| [TC-STEAM-01](#tc-steam-01-link-steam-and-show-achievements) | Link Steam and show achievements | 23, 24, 25, 26 | P | Template |
| [TC-FRIEND-01](#tc-friend-01-send-accept-and-deny-friend-requests) | Send, accept, and deny friend requests | 30 | P, N | Template |
| [TC-DEV-01](#tc-dev-01-register-as-a-game-developer) | Register as a game developer | 32 | P, N | Template |
| [TC-DEV-02](#tc-dev-02-developer-deletes-a-guideline-violating-review) | Developer deletes a guideline-violating review | 32 | P | Template |
| [TC-RATE-02](#tc-rate-02-rating-value-boundaries) | Rating value boundaries | 05, 10, 11 | P, N, B | Template |
| [TC-RATE-03](#tc-rate-03-edit-and-delete-own-review-only) | Edit and delete own review only | 07, 08, 10 | P, N | Template |
| [TC-LOGIN-02](#tc-login-02-invalid-credentials-logout-and-protected-actions) | Invalid credentials, logout, and protected actions | 01, 02, 04 | N, B, E | Template |
| [TC-STEAM-02](#tc-steam-02-steam-errors-and-disconnect) | Steam errors and disconnect | 23, 27 | N, E | Template |
| [TC-SORT-02](#tc-sort-02-top-rated-minimum-rating-count) | Top Rated minimum rating count | 11, 12, 13 | P, B | Proposed |
| [TC-SORT-03](#tc-sort-03-combined-filters-and-empty-results) | Combined filters and empty results | 15, 16 | P, N | Proposed |
| [TC-RATE-04](#tc-rate-04-review-input-validation-and-sanitization) | Review input validation and sanitization | 05, 06, 10 | N, B, E | Proposed |
| [TC-CAT-01](#tc-cat-01-game-search-and-detail) | Game search and detail | Catalog gap | P, N, E | Proposed |
| [TC-WISH-01](#tc-wish-01-friends-wishlist-and-privacy) | Friend's wishlist and privacy | 28, 29 | P, N | Proposed |
| [TC-PRIV-01](#tc-priv-01-profile-activity-privacy) | Profile activity privacy | 31 | P, N | Proposed |
| [TC-DEV-03](#tc-dev-03-developer-review-filters) | Developer review filters | 33 | P, N | Proposed |
| [TC-A11Y-01](#tc-a11y-01-keyboard-and-screen-reader-access) | Keyboard and screen reader access | 34 | P | Proposed |

---

## Template cases

### TC-RATE-01: Post a rating and review

Logged-in users can rate a game and leave a written review, which is then visible to everyone.

- **PBIs:** 05, 06, 07, 09, 11
- **Precondition:** `tester1` is logged in.
- **Steps:**
  1. Open the Game Detail page of any game.
  2. Select a rating from 1 to 5 and write a review.
  3. Click Post, then refresh the page.
  4. Confirm the rating and review are shown.
  5. Log out and confirm the review is still visible.
  6. Open `tester1`'s profile and confirm the review is listed.
- **Test data:** `tester1`.
- **Expected result:** The review appears on the Game Detail page and on `tester1`'s profile, for logged-in and logged-out visitors.
- **Postcondition:** The rating and review are stored in MongoDB, linked to the user and game, with a submission date. The game's average rating and rating count are updated. The review appears in the community reviews list.
- **Automate as:** Integration test for `POST /api/games/:id/log` checking the stored document and the updated `ratingAvg`/`ratingCount`. Unit test that `RatingForm` submits the selected value.

### TC-LOGIN-01: Log in and view profile

Users can log in, see their profile with the correct username, and see their wishlist, backlog, and reviews on it.

- **PBIs:** 01, 03, 19, 22
- **Precondition:** `tester1` exists and is logged out.
- **Steps:**
  1. Log in with valid credentials.
  2. Open the Profile page and confirm the username.
  3. Scroll through Wishlist and Backlog.
  4. Add games to, and remove games from, Wishlist and Backlog.
  5. Post a review, return to Profile, and confirm it appears under Reviews.
- **Test data:** `tester1`.
- **Expected result:** The profile updates as the user adds and removes games and posts reviews.
- **Postcondition:** Wishlist, backlog, and reviews are updated in MongoDB and linked to the correct user and game.
- **Automate as:** Integration test for `GET /api/users/:id/logs`. Unit test for the profile component's rendering of each section, including empty sections.

### TC-SORT-01: Sort and filter by category and rating

Users can sort games by rating in either direction and filter by category.

- **PBIs:** 12, 14, 15
- **Precondition:** None. The catalog is seeded with rated games in several categories.
- **Steps:**
  1. Open the Game Ratings page.
  2. Sort by Top Rated.
  3. Select several categories and confirm results stay in descending rating order.
  4. Sort by Least Rated and confirm ascending order.
  5. Select All games, then several individual categories.
- **Test data:** Seeded catalog.
- **Expected result:** The list matches the selected category and is correctly sorted in both directions.
- **Postcondition:** Read-only. No data changes.
- **Automate as:** Integration test for `GET /api/games` with `genre` and `sort` parameters.

### TC-USRDATA-01: Add and remove wishlist games

Logged-in users can add games to and remove games from their wishlist.

- **PBIs:** 17, 18, 19
- **Precondition:** `tester1` is logged in.
- **Steps:**
  1. From the Profile or Game Detail page, add a game to the wishlist, then remove it.
  2. Add several games, remove only some, and confirm the list matches.
- **Test data:** `tester1`.
- **Expected result:** The wishlist updates on both the Profile page and the Wishlist page.
- **Postcondition:** The wishlist is updated in MongoDB for that user.
- **Automate as:** Integration test that sets and clears the `wishlist` status on a log, and that adding the same game twice doesn't create a duplicate.

### TC-USRDATA-02: Add and remove backlog games

Logged-in users can add games to and remove games from their backlog.

- **PBIs:** 20, 21, 22
- **Precondition:** `tester1` is logged in.
- **Steps:**
  1. From the Profile or Game Detail page, add a game to the backlog, then remove it.
  2. Add several games, remove only some, and confirm the list matches.
- **Test data:** `tester1`.
- **Expected result:** The backlog updates on both the Profile page and the Backlog page.
- **Postcondition:** The backlog is updated in MongoDB for that user.
- **Automate as:** Integration test that sets and clears the `backlog` status. Unit test that moving a game from backlog to played removes it from the backlog view.

### TC-STEAM-01: Link Steam and show achievements

Users can link a Steam account so their achievements for a game are shown next to their review.

- **PBIs:** 23, 24, 25, 26
- **Precondition:** `tester1` is logged in and has access to `steam-public`.
- **Steps:**
  1. Open Profile and click Link Steam.
  2. Authorize the login and import achievements.
  3. Review a game that has achievements on that Steam account and click Post.
  4. Confirm the achievements are listed with the review.
- **Test data:** `tester1`, `steam-public`.
- **Expected result:** The Game Detail page shows the review with the user's achievements for that game.
- **Postcondition:** The user's Steam ID is saved in MongoDB. Express calls the Steam Web API and the frontend displays the result.
- **Automate as:** Integration test with the Steam API mocked, checking that owned games are matched to local records by `externalId`. Steam tests stay isolated so they can't block the MVP suite.

### TC-FRIEND-01: Send, accept, and deny friend requests

Users can send friend requests, and the other user can accept or deny them.

- **PBIs:** 30 (the backlog says "follow/unfollow"; see [Open questions](#open-questions))
- **Precondition:** `tester1` and `tester2` exist, plus a third account for the deny case.
- **Steps:**
  1. Log in as `tester1`, search for `tester2`, open their profile, and click Send Friend Request.
  2. Log out, log in as `tester2`, open notifications, and click Accept.
  3. Confirm each profile shows Friend when viewed by the other user.
  4. Repeat with the third account, but click Deny.
  5. Confirm the denied request no longer appears for either user.
- **Test data:** `tester1`, `tester2`, a third account.
- **Expected result:** Accepted users see each other as friends. Denied requests disappear for both users.
- **Postcondition:** MongoDB stores the friendship. No record remains for the denied request.
- **Automate as:** Integration tests for request, accept, and deny, including sending a request to yourself and sending a duplicate request (both rejected).

### TC-DEV-01: Register as a game developer

Game developers can register an account that is allowed to remove guideline-violating reviews on their own game.

- **PBIs:** 32
- **Precondition:** Logged out.
- **Steps:**
  1. Click Sign up and enter a valid email, username, and password.
  2. Check "I certify that I am a Game Developer for..." and enter a game that isn't in the catalog. Confirm an error.
  3. Enter a game that is in the catalog and complete registration.
  4. Open Profile and confirm the developer account.
- **Test data:** `devtester`.
- **Expected result:** The developer has all regular user permissions, plus a Delete icon on reviews for their registered game only.
- **Postcondition:** MongoDB stores the user with developer status and the linked game. The backend checks developer status before allowing any moderation action.
- **Automate as:** Integration tests for registration with a valid game and with an unknown game. Unit test that the Delete icon renders only for the developer's own game.

### TC-DEV-02: Developer deletes a guideline-violating review

Developers can delete reviews on their game that violate community guidelines.

- **PBIs:** 32
- **Precondition:** `devtester` exists. `tester1` has published a review on the developer's game.
- **Steps:**
  1. Log in as `devtester` and open their game.
  2. Click Delete on the violating review and confirm the prompt.
  3. Refresh and confirm the review is gone from the Game Detail page and from `tester1`'s profile.
- **Test data:** `devtester`, `tester1`.
- **Expected result:** No user can see the deleted review anywhere.
- **Postcondition:** The review is removed from MongoDB and the game's average rating and rating count are recalculated.
- **Automate as:** Integration tests: the developer deletes a review on their own game (success), and tries to delete a review on another game (403).

### TC-RATE-02: Rating value boundaries

Ratings must be whole numbers from 1 to 5.

- **PBIs:** 05, 10, 11
- **Precondition:** `tester1` is logged in.
- **Steps:**
  1. Open the Game Detail page of any game.
  2. Try to submit a rating of 6 and confirm an error.
  3. Submit a rating of 1, then delete it.
  4. Repeat for 2, 3, 4, and 5, deleting after each.
  5. Try to submit 5.4 and confirm an error.
- **Test data:** `tester1`. Ratings 6, 1, 2, 3, 4, 5, 5.4. Also add 0 and -1, which the template doesn't include.
- **Expected result:** Only 1 to 5 are accepted. Non-integers and values outside the range show an error. Deleting a rating updates the average and count.
- **Postcondition:** MongoDB updates the user's rating and the game's rating count and average.
- **Automate as:** Unit test for the rating validator (0, 1, 5, 6, 5.4, empty, non-numeric). Integration test that the API rejects the same values with 400 even if the UI is bypassed.

### TC-RATE-03: Edit and delete own review only

Users can edit and delete their own ratings and reviews, but not other users'. Rating the same game twice updates the existing review instead of creating a duplicate.

- **PBIs:** 07, 08, 10
- **Precondition:** `tester1` and `tester2` exist. `tester2` has already reviewed the test game.
- **Steps:**
  1. Log in as `tester1` and open the test game's Game Detail page.
  2. Post a 3-star rating with a short review.
  3. Rate the same game again with 4 stars. Confirm only one review from `tester1` exists.
  4. Click Edit, change the rating to 5, update the text, and click Save. Refresh and confirm the changes.
  5. Confirm there is no Edit or Delete option on `tester2`'s review.
  6. Send `PATCH` and `DELETE /api/logs/:id` for `tester2`'s review directly and confirm both are rejected.
  7. Delete your own review and refresh.
- **Test data:** `tester1`, `tester2`. Test game: Hades.
- **Expected result:** Edits show on the Game Detail page and on `tester1`'s profile. There is never more than one review per user per game. `tester2`'s review has no Edit/Delete controls, direct API attempts return 403, and the review is unchanged. After deletion, `tester1`'s review no longer appears anywhere.
- **Postcondition:** MongoDB holds at most one log per (user, game). `tester1`'s log is updated and then removed. `tester2`'s log is unchanged. The game's average and count are recalculated after each edit and delete.
- **Automate as:** Integration tests for upsert, owner `PATCH`/`DELETE` (200), non-owner `PATCH`/`DELETE` (403), and the unique (user, game) index.

### TC-LOGIN-02: Invalid credentials, logout, and protected actions

Registration and login reject invalid input. Logout ends the session. Actions that need an account are blocked when logged out.

- **PBIs:** 01, 02, 04
- **Precondition:** `tester1` exists. The user starts logged out.
- **Steps:**
  1. Sign up with `tester1`'s existing email and confirm an error.
  2. Sign up with an invalid email format and confirm an error.
  3. Sign up with a password one character under the minimum and confirm an error. Then use a password exactly at the minimum and confirm success.
  4. Log in with the right email and a wrong password, then with an unregistered email. Confirm both fail.
  5. Log in with valid credentials, then click Log out.
  6. Press the browser Back button and try to open Profile or post a rating.
  7. Send `POST /api/games/:id/log` with no token, then with a tampered token.
- **Test data:** Invalid email `tester1@`. Passwords at 7 and 8 characters (assumes an 8-character minimum). Wrong password `WrongPass1`. Unregistered email `nobody@example.com`.
- **Expected result:** Each invalid sign-up shows a clear error and creates no account. The minimum-length password is accepted. Both failed logins show the same generic "Invalid email or password" message. After logout, protected pages redirect to login. Requests with a missing or tampered token return 401.
- **Postcondition:** No duplicate or invalid users in MongoDB. Passwords are stored only as hashes. The session or token is invalid after logout.
- **Automate as:** Unit tests for email and password validators. Integration tests for register, login, logout, and the auth middleware (no token, bad token, expired token).

### TC-STEAM-02: Steam errors and disconnect

Steam integration handles private profiles, missing data, and API failures without breaking the rest of the site. Users can disconnect Steam.

- **PBIs:** 23, 27
- **Precondition:** `tester1` is logged in. A way to simulate a Steam outage in the test environment, such as an invalid `STEAM_API_KEY` in `.env`.
- **Steps:**
  1. Click Link Steam with `steam-private`. Confirm an explanatory message and that nothing is imported.
  2. Unlink, then link `steam-public`, which owns at least one game that isn't in the catalog. Confirm that game is skipped without an error.
  3. Simulate a Steam outage and open the Profile and a Game Detail page. Confirm a "Steam data unavailable" message while ratings and reviews still load.
  4. Post a rating during the outage and confirm it saves.
  5. Restore the API and click Disconnect Steam.
- **Test data:** `tester1`, `steam-public`, `steam-private`, invalid `STEAM_API_KEY`.
- **Expected result:** The private profile shows a message asking the user to make Game Details public. Unmatched games are skipped quietly. During an outage, the site shows a friendly message instead of a crash or a 500 page, and ratings, reviews, wishlist, and backlog keep working. After disconnecting, achievements no longer appear on the profile or next to reviews.
- **Postcondition:** No partial or incorrect Steam data is saved. Steam errors are logged on the server. After disconnecting, the user's `steamId` and imported achievements are removed, and their ratings and reviews are unchanged.
- **Automate as:** Integration tests with the Steam client mocked to return a private profile, an empty library, a timeout, and a 500 error.

---

## Proposed additional cases

These cases cover PBIs and guideline items that the template misses.

### TC-SORT-02: Top Rated minimum rating count

The Top Rated list only ranks games with at least the minimum number of ratings, so one 5-star rating can't outrank many high ratings.

- **PBIs:** 11, 12, 13
- **Precondition:** The minimum rating count is configured (for example, 3). Test games are seeded with known ratings.
- **Steps:**
  1. Seed Game A with one 5-star rating and Game B with five ratings that average 4.6.
  2. Open Top Rated. Confirm Game B is listed and Game A is not.
  3. Add ratings to Game A until it has exactly 3.
  4. Refresh Top Rated and confirm Game A appears in the correct position.
- **Test data:** Game A: Celeste (ratings: 5). Game B: Stardew Valley (ratings: 5, 5, 5, 4, 4). Threshold: 3.
- **Expected result:** Games below the threshold are excluded. A game with exactly the threshold count is included. The list stays sorted by average, descending, and shows each game's average and count.
- **Postcondition:** The ranking query doesn't change data. New ratings update Game A's average and count.
- **Automate as:** Unit test for the average calculation (no ratings, one rating, many ratings, after a deletion). Integration test for `GET /api/games/top` at threshold − 1, threshold, and threshold + 1.

### TC-SORT-03: Combined filters and empty results

Combining category and platform filters with sorting returns only games that match every filter. When nothing matches, the page shows an empty-state message.

- **PBIs:** 15, 16
- **Precondition:** The catalog is seeded with games across several categories and platforms.
- **Steps:**
  1. Open the Game Ratings page. Select Category: RPG and Platform: PC, then sort by Top Rated.
  2. Confirm every result is both an RPG and on PC, in descending rating order.
  3. Select a combination with no matches.
  4. Confirm the empty-state message.
  5. Clear all filters and confirm the full list returns.
- **Test data:** RPG + PC (has matches). Sports + Nintendo 3DS (no matches in the seed data).
- **Expected result:** Combined filters return only games that match all of them, sorted correctly. A combination with no matches shows a message like "No games match these filters" with no error or broken layout. Clearing filters restores the full list.
- **Postcondition:** Read-only. No data changes.
- **Automate as:** Integration test for `GET /api/games` with combined filters, no matches (200 with an empty array, not 404), and an unknown genre value. Unit test for the empty-state component.

### TC-RATE-04: Review input validation and sanitization

The server validates review input regardless of what the UI allows, and review text is displayed safely.

- **PBIs:** 05, 06, 10
- **Precondition:** `tester1` is logged in. The team has agreed on a maximum review length.
- **Steps:**
  1. Submit a review exactly at the maximum length and confirm it saves.
  2. Submit a review one character (or word) over the maximum and confirm an error.
  3. Submit a rating with an empty review and confirm the rating saves without text.
  4. Submit a review containing `<script>alert(1)</script>` and confirm it displays as plain text and doesn't run.
  5. Send `POST /api/games/:id/log` with a missing rating, a string rating (`"five"`), and an extra unexpected field such as `ratingAvg`. Confirm each is rejected or the extra field is ignored.
  6. Post a review to a game ID that doesn't exist, and to a malformed ID.
- **Test data:** Review text at the maximum, at maximum + 1, empty, and with a script tag. Malformed ID `abc`. A valid but unknown ObjectId.
- **Expected result:** Text at the limit is accepted and text over it is rejected with a clear message. Script content is shown as text. Malformed requests return 400, unknown games return 404, and no request changes a game's aggregate fields directly.
- **Postcondition:** Only valid reviews are stored. No stored review causes script execution when displayed.
- **Automate as:** Unit tests for the review validator. Integration tests for each bad request and its status code.

### TC-CAT-01: Game search and detail

Users can search the catalog by title and open a game's detail page. No PBI covers this yet, but every other feature depends on it.

- **PBIs:** Catalog gap (ingestion, search, detail). See CLAUDE.md, open question 3.
- **Precondition:** The catalog has been ingested or seeded.
- **Steps:**
  1. Search for a full title and confirm it is the top result.
  2. Search for a partial title in mixed case (for example, `stardew`) and confirm it matches.
  3. Search for a title that doesn't exist and confirm an empty-state message.
  4. Page through a search with more results than one page holds.
  5. Open a game and confirm the cover, title, genres, platforms, release date, average rating, and rating count.
  6. Open `/games/<unknown id>` and `/games/abc`.
- **Test data:** "Stardew Valley", "stardew", "zzzz-no-such-game", one unknown ObjectId, `abc`.
- **Expected result:** Searches are case-insensitive and match partial titles. Pagination doesn't repeat or skip games. A game with no ratings shows "No ratings yet" instead of 0 or NaN. An unknown ID shows a "Game not found" page, and a malformed ID doesn't crash the server.
- **Postcondition:** Read-only. Re-running ingestion doesn't create duplicate games (unique `externalId`).
- **Automate as:** Integration tests for `GET /api/games?q=`, pagination boundaries (first page, last page, past the last page), and `GET /api/games/:id` returning 200, 404, and 400. Unit test that ingestion is idempotent.

### TC-WISH-01: Friend's wishlist and privacy

Users can view a friend's wishlist when its owner allows it, and the owner can hide it.

- **PBIs:** 28, 29
- **Precondition:** `tester1` and `tester2` are friends. A third user is not a friend of `tester2`. `tester2` has games on their wishlist.
- **Steps:**
  1. As `tester2`, set wishlist visibility to Friends.
  2. As `tester1`, open `tester2`'s profile and confirm the wishlist is visible.
  3. As the third user, open `tester2`'s profile and confirm the wishlist is hidden.
  4. As `tester2`, set visibility to Private. Confirm `tester1` can no longer see it.
  5. As the third user, request `tester2`'s wishlist through the API directly.
- **Test data:** `tester1`, `tester2`, a third account.
- **Expected result:** The wishlist is shown only to the viewers the setting allows. Changes take effect immediately. The API applies the same rules as the UI.
- **Postcondition:** The visibility setting is stored on `tester2`'s profile. No wishlist data changes.
- **Automate as:** Integration tests for each visibility setting × viewer (owner, friend, non-friend, logged out).

### TC-PRIV-01: Profile activity privacy

Users control who can see their activity (ratings, reviews, play history) on their profile.

- **PBIs:** 31
- **Precondition:** `tester2` has ratings and play history.
- **Steps:**
  1. As `tester2`, set activity visibility to Private.
  2. As `tester1` and while logged out, open `tester2`'s profile and confirm activity is hidden.
  3. Confirm `tester2`'s public reviews still count toward each game's average rating.
  4. Set visibility back to Public and confirm activity is visible again.
- **Test data:** `tester1`, `tester2`.
- **Expected result:** Private activity is hidden on the profile and from `GET /api/users/:id/logs` for other viewers, while the owner still sees everything.
- **Postcondition:** The visibility setting is stored. Game aggregates are unchanged.
- **Automate as:** Integration tests for `GET /api/users/:id/logs` as the owner, as another user, and while logged out.

### TC-DEV-03: Developer review filters

Developers can filter reviews of their game by rating and date.

- **PBIs:** 33
- **Precondition:** `devtester` is logged in. Their game has reviews with a range of ratings and dates.
- **Steps:**
  1. Open the developer review view.
  2. Filter by 1-star reviews and confirm only 1-star reviews are shown.
  3. Filter by a date range, including a range where the start and end date are the same day.
  4. Combine rating and date filters.
  5. Pick a combination with no matching reviews and confirm the empty-state message.
  6. Try to open the developer view for a game the developer isn't registered for.
- **Test data:** `devtester`. Seeded reviews spanning ratings 1–5 and several dates.
- **Expected result:** Filters return only matching reviews, date ranges include both end dates, and empty results show a message. The developer view for another game returns 403.
- **Postcondition:** Read-only. No data changes.
- **Automate as:** Integration tests for the filter query and the access check.

### TC-A11Y-01: Keyboard and screen reader access

Core flows work with a keyboard and a screen reader.

- **PBIs:** 34
- **Precondition:** None.
- **Steps:**
  1. Using only the keyboard, log in, search for a game, rate it, and post a review.
  2. Confirm focus is visible at every step and the tab order is logical.
  3. With a screen reader, confirm the rating control announces its current value and the form errors are read aloud.
  4. Run an automated accessibility checker on the Game Detail and Profile pages.
- **Test data:** `tester1`.
- **Expected result:** Every core flow can be completed without a mouse. Inputs have labels, cover images have alt text, and the checker reports no critical issues.
- **Postcondition:** No data changes beyond the posted review.
- **Automate as:** Unit tests that query components by accessible role and label (React Testing Library's `getByRole`/`getByLabelText`), which fail when labels are missing.

---

## Automated test traceability

Where each case is covered in code, as of 2026-11-30. Test names are quoted from the files, and most of them carry the TC ID in brackets or parentheses. A case marked **open PR** is covered only on a branch that hasn't merged yet. **Manual** means no automated test covers that part, so run the steps above. Update this table when tests change.

| Case | Automated coverage | Still manual |
|---|---|---|
| TC-RATE-01 | `server/test/logs.test.js` "posts a rating and review and updates the game average"; `frontend/src/components/ReviewForm.test.jsx` [TC-RATE-01]; `frontend/src/App.test.jsx` [TC-RATE-01]; browser: [TC-E2E-03], [TC-E2E-06] | — |
| TC-LOGIN-01 | `server/test/auth.test.js` Google and password login; `server/test/users.test.js` "public profile and history…" (PBI-03); `frontend/src/App.test.jsx` [TC-LOGIN-01]; browser: [TC-E2E-03], [TC-E2E-06] | — |
| TC-SORT-01 | `server/test/games.test.js` "searches, filters, and sorts together"; `database/tests/games.test.js` filter and sort tests; `frontend/src/App.test.jsx` [TC-FE-APP-14] | — |
| TC-USRDATA-01 | `server/test/users.test.js` "adds and removes wishlist games"; `frontend/src/App.test.jsx` [TC-USRDATA-01]; `frontend/src/components/GameCard.test.jsx` [TC-FE-WISHLIST-01/02] | — |
| TC-USRDATA-02 | `server/test/users.test.js` "adds and removes backlog games, keeping any rating"; `frontend/src/App.test.jsx` [TC-USRDATA-02-backlog] | — |
| TC-STEAM-01 | Linking: `server/test/steam.test.js`; `frontend/src/components/SteamConnection.test.jsx` [PBI-23]. Library sync: `server/test/steamLibrary.test.js`; `SteamConnection.test.jsx` [TC-STEAM-01]. Catalog matching: `database/tests/steamMatch.test.js` and `server/test/steamLibrary.test.js` "catalog matching". Achievements: `server/test/steamAchievements.test.js`; `frontend/src/components/SteamLibrary.test.jsx` [PBI-24]. Achievements by SideQuest game, with activity privacy (PBI-26): `server/test/userAchievements.test.js`; `frontend/src/App.test.jsx` [TC-STEAM-01] game page progress | Real Steam accounts |
| TC-FRIEND-01 | `server/test/follows.test.js`; `frontend/src/components/FollowSummary.test.jsx` and `frontend/src/pages/FollowListPage.test.jsx` [TC-FRIEND-01]; browser: [TC-E2E-07] (one-way follows, see `docs/decisions.md` D2) | — |
| TC-DEV-01 | `server/test/developers.test.js`; `frontend/src/pages/DeveloperPages.test.jsx` | — |
| TC-DEV-02 | `server/test/developers.test.js`; `frontend/src/pages/DeveloperPages.test.jsx` | — |
| TC-RATE-02 | `server/test/logs.test.js` "accepts ratings 1 to 5 and rejects everything else"; `database/tests/models.test.js` "Review rating"; `frontend/src/components/RatingInput.test.jsx` [TC-RATE-02] | — |
| TC-RATE-03 | `server/test/logs.test.js` "only the owner can edit or delete a record"; `frontend/src/App.test.jsx` [TC-RATE-03] | — |
| TC-LOGIN-02 | `server/test/auth.test.js` invalid credentials, wrong passwords, rate limits, tampered cookies, logout; `server/test/session.test.js` protected routes; `frontend/src/App.test.jsx` [TC-LOGIN-02]; `frontend/src/services/password-ui.test.jsx` [TC-FE-PASSWORD-01–06] | — |
| TC-STEAM-02 | Server (#58): error mapping (timeout, 429, 5xx, bad key) in `server/test/steamApi.test.js`; private profile, outage, rate limit, bad or missing key, unlinked user in `server/test/steamLibrary.test.js`; no achievements, missing or partial schema, stale cache, schema retry backoff in `server/test/steamAchievements.test.js`; null instead of errors when Steam is off, fails or the profile is private in `server/test/userAchievements.test.js`; disconnect purge in `server/test/steam.test.js`. UI (#55–#57, #58): private profile steps and Try again `SteamConnection.test.jsx` [#55]; no achievements and missing icons or descriptions `SteamLibrary.test.jsx` [#56]; stale banner `SteamLibrary.test.jsx` [#57]; outage, unlinked, Steam disabled `SteamConnection.test.jsx` and `SteamLibrary.test.jsx` [TC-STEAM-02]; profile and game page still render when every Steam call fails `App.test.jsx` [TC-STEAM-02] | Ratings and reviews still work during a real Steam outage (browser, step 3–4) |
| TC-SORT-02 | `server/test/games.test.js` "ranks only games at or above the minimum rating count"; `database/tests/games.test.js` "ranks top games…"; `frontend/src/App.test.jsx` [TC-SORT-02] | — |
| TC-SORT-03 | `server/test/games.test.js` "searches, filters, and sorts together", "returns an empty page…"; `frontend/src/App.test.jsx` [TC-SORT-03] | — |
| TC-RATE-04 | `server/test/logs.test.js` "validates review text and request shape"; `frontend/src/components/ReviewForm.test.jsx` [TC-FE-RATE-05] (2000-character boundary) | — (`frontend/src/App.xss.test.jsx` covers XSS rendering) |
| TC-CAT-01 | `server/test/games.test.js` "distinguishes an invalid game id from a missing game", "rejects bad query parameters"; `database/tests/games.test.js`; `frontend/src/App.test.jsx` [TC-FE-UNAVAILABLE-DETAIL] | — |
| TC-WISH-01 | `server/test/users.test.js` "wishlists are private by default and the owner can share them"; `frontend/src/App.test.jsx` [TC-WISH-01], [TC-FE-PRIVACY-01] | — |
| TC-PRIV-01 | `server/test/privacy.test.js` | — |
| TC-DEV-03 | `server/test/dev-reviews.test.js`; `frontend/src/pages/DeveloperPages.test.jsx` | — |
| TC-A11Y-01 | `frontend/src/components/Layout.test.jsx` [TC-FE-NAV-01–03]; `frontend/src/components/RatingInput.test.jsx` [TC-FE-RATE-01]; `frontend/e2e/frontend.spec.js` [TC-FE-BROWSER-02] | Screen reader pass |

### Full-stack browser flows (PBI-34, #78, #79)

`npm run test:e2e --prefix frontend` runs these in Chromium against the real API and an in-memory MongoDB seeded from `server/test/e2e/seed.js`. Only Google and Steam are stubbed, at their boundaries (`server/test/e2e/server.js`).

| Test | File | Flow |
|---|---|---|
| TC-E2E-01–05 | `frontend/e2e/real/full-stack.spec.js` | Browse and filter the catalog; public profiles; rate, review and log out; stubbed Google sign-in; delete an account |
| TC-E2E-06 | `frontend/e2e/real/sprint1-flow.spec.js` | #78: register → search → rate and review → the average updates → rankings → combined filters → wishlist and backlog → follow a friend and read their public wishlist → log out |
| TC-E2E-07 | `frontend/e2e/real/sprint2-flows.spec.js` | #79: followers-only activity blocks a stranger and a non-follower → follow unlocks it → a developer filters reviews (kept in the URL) and removes one with a reason → the rating updates and the author sees the reason |
| TC-E2E-08 | `frontend/e2e/real/sprint2-flows.spec.js` | #79: link a stubbed Steam account → sync → matched and unmatched games → rate the matched game → achievement progress beside the rating and in the profile history |

### Regression run before the demo

Run on 2026-11-30 on `main` at dcbc9b2, after #128–#132 merged, with Docker MongoDB running locally.

| Suite | Command | Result |
|---|---|---|
| Database | `cd database && npm test` | 128 passed, 0 failed |
| Server unit | `cd server && npm test` | 233 passed, 0 failed |
| Server integration (Docker MongoDB) | `cd server && npm run test:integration` | 6 passed, 0 failed |
| Frontend unit | `cd frontend && npm test` | 172 passed, 0 failed |
| Frontend lint | `cd frontend && npm run lint` | 0 errors, 4 warnings (known: `useApi.js` hook dependencies, `App.jsx` setState in an effect) |
| Frontend build | `cd frontend && npm run build` | Passed |
| Browser specs (desktop, tablet, mobile) | `cd frontend && npm run test:browser` | 27 passed, 0 failed |
| Full-stack browser flows | `cd frontend && npm run test:e2e` | 5 passed, 0 failed |

Run the browser specs with `GOOGLE_CLIENT_ID=` and `VITE_GOOGLE_CLIENT_ID=` set empty. [TC-FE-BROWSER-07] checks the placeholder Google button shown when no client ID is configured; with a real ID in `.env` the live Google button renders instead and that one check fails on every viewport. CI has no `.env`, so it is unaffected. First-time setup: `npx playwright install chromium`.

**Demo data:** `MONGODB_DB_NAME=sidequest_demo npm run seed:demo` in `server/` (#131) seeds users for every privacy setting, ratings, follows, an approved developer and a removed review. The accounts are listed in `server/README.md`.

## Rubric coverage

How the set above maps to the course's testing guidelines:

| Guideline | Where it's covered |
|---|---|
| Tests for all user stories | Every Sprint 1 and 2 PBI with user-facing behavior maps to at least one case in the [summary table](#coverage-summary). |
| Unit and integration testing | Each case's **Automate as** line names its unit and integration tests. |
| Test suite runs multiple cases | Vitest suites in `database/` and `frontend/`, run by `npm test` and by CI on every PR. |
| All methods and classes covered | Met in code: every model, route handler, middleware, and component gets a test file as it is built. |
| Integration tests for related components | Route + database tests (`mongodb-memory-server`). Steam tests use a mocked client. |
| Positive and negative cases | See the Types column. Every feature area has at least one N case. |
| Boundary conditions | TC-RATE-02 (rating range), TC-RATE-04 (review length), TC-LOGIN-02 (password length), TC-SORT-02 (rating-count threshold), TC-CAT-01 (pagination), TC-DEV-03 (date range ends). |
| All input conditions and return values | Status codes are listed for each API case: 200, 400, 401, 403, 404. |
| Errors and exceptions | TC-STEAM-02 (external API failures), TC-RATE-04 (malformed input), TC-CAT-01 (unknown or malformed IDs), TC-LOGIN-02 (bad tokens). |

## Open questions

These affect expected results and should be settled by the team:

1. **Rating scale.** Decided: whole numbers 1–5 ([decisions.md](decisions.md), D1). TC-RATE-02 stands as written.
2. **Wording of TC-RATE-01.** "Users are not able to delete reviews on any/all games" reads as if users can't delete their own reviews, which conflicts with PBI-08 and TC-RATE-03. It most likely means users can't delete other people's reviews.
3. **Friends or follows.** Decided: one-way follows ([decisions.md](decisions.md), D2). TC-FRIEND-01 is automated as follow/unfollow.
4. **Validation limits.** Minimum password length, maximum review length, and the Top Rated threshold need agreed values.
5. **Developer verification.** TC-DEV-01 accepts the developer's own claim to have made a game. Decide whether that's enough for a class project or needs manual approval.
