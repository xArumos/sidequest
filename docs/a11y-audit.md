# Accessibility audit (PBI-34, #80, #81)

Date: 2026-11-30. Covers TC-A11Y-01.

This audit has two parts. The automated checks below run in CI on every pull request. The manual screen-reader pass at the end **has not been done yet**. Someone has to do it with NVDA or VoiceOver before #81 can be closed.

## 1. Automated checks

Both specs run against the Vite dev server with a mocked API (`frontend/e2e/fixtures/mock-api.js`). The mock returns populated synthetic data, so each page renders its filled-in state and not only the empty one. They run in the mocked browser suite at three viewports: desktop 1280×900, tablet 768×1024 and mobile 390×844.

```bash
cd frontend
GOOGLE_CLIENT_ID= VITE_GOOGLE_CLIENT_ID= npm run test:browser   # frontend, a11y and keyboard specs
```

CI runs the same command in the `e2e` job, before the full-stack suite.

### 1.1 axe scans (`frontend/e2e/a11y.spec.js`, #80)

- **Tool:** `@axe-core/playwright` 4.14.0 (axe-core 4.14.1).
- **Rule tags:** `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `best-practice`.
- **Pages:** every route in `src/App.jsx`, both signed out and signed in (signed in as an admin who develops the mock games): `/`, `/login`, `/register`, `/games`, `/games/:id`, `/rankings`, `/users/:id`, `/profile`, `/profile/edit`, `/wishlist`, `/backlog`, `/dev`, `/admin` and an unknown path.
  - Signed out, the protected routes redirect to `/login`. Signed in, `/login` and `/register` redirect to `/profile`. The scan covers the page each route actually lands on.
  - Two open states are also scanned: the delete-account dialog and the developer review-removal form.
- **Pass rule:** any `serious` or `critical` violation fails the test. Minor and moderate violations, plus axe's "needs review" results, are attached to the Playwright report as `axe-results.json`.
- **Gradients:** axe cannot measure contrast over a CSS gradient. It marks that text "needs review" instead of failing it, and the page background, header and primary buttons are all gradients. The first scan therefore reported no serious violations because it had not measured contrast for most of the page. The spec now swaps each gradient for its worst-case solid stop before scanning, so the contrast rule measures everything.
- **Result:** 87 scans (29 per viewport) pass.

### 1.2 Keyboard-only flows (`frontend/e2e/keyboard.spec.js`, #81)

These tests use only Tab, Shift+Tab, Enter, Space, the arrow keys and Escape. Nothing is clicked. At every Tab stop the focused element must show an outline or box-shadow. Reaching each target also proves that focus was not trapped on the way.

| Flow | What is asserted |
|---|---|
| Sign in | Tab to "Username or email", type, Tab to Password, Enter submits, profile loads |
| Search | Tab to the search box, type, results filter, Tab to a result's "View details", Enter opens the game |
| Rate and review | Tab to "Rate 4 stars", Space selects it (`aria-pressed`), type a review, Enter submits, the POST body is checked, "Review saved." appears |
| Wishlist and backlog | Add to wishlist from the game page, Shift+Tab back to the nav, open Wishlist, remove the game, then remove a game from the backlog |
| Delete-account dialog | Focus starts in the field. Tab and Shift+Tab wrap inside the dialog. An empty submit shows the error and keeps focus on the field. Escape closes the dialog and returns focus to "Delete account…". Confirming deletes the account |
| Developer filters and removal | ArrowDown on Sort updates the URL. "Clear filters" resets it and moves focus to the Game filter. "Remove review by …" focuses the reason field, and Cancel returns focus to the opener. An empty submit shows the error and refocuses the field. Removing focuses the "Review removed." status |
| No traps | Tab from the top reaches the last footer link on the home, game detail and edit profile pages |

**Result:** 27 runs (9 per viewport) pass.

**Known limit:** a date field's calendar button lives in the browser's own shadow DOM, so page CSS cannot read or style its focus ring. The spec skips the focus-indicator check for that one stop and relies on the browser's built-in focus ring there.

## 2. What the first scans found and what was fixed

| Finding | Rule / impact | Where | Fix |
|---|---|---|---|
| White text on the primary gradient measured 2.8–3.2:1 (needs 4.5:1) | `color-contrast`, serious | `.primary-button` ("Join now", "Log in" submit, "Add to wishlist", "Submit review" and similar) and `.rank-number` | The gradient changed from `#7c6ef6 → #5f9bff` to `#6153e0 → #3a6ad8`. White text now measures 5.5:1 and 5.0:1 (`App.css`) |
| The "Sign up now" / "Log in here" link differed from its sentence only by colour (1.31:1) | `link-in-text-block`, serious | `.auth-switch a` on `/login` and `/register` | The link is now underlined (`App.css`) |
| `aria-label` on a plain `<p>`, which screen readers may ignore | `aria-prohibited-attr`, serious (axe "needs review") | Star ratings on the feed, game reviews, profile history and developer reviews | Added `role="img"` so the "N out of 5 stars" label is announced (`App.jsx`, `DeveloperPages.jsx`) |
| Focus fell to the page body after "Clear filters" removed itself | Keyboard flow | `/dev` | Focus now moves to the Game filter (`DeveloperPages.jsx`) |

### Still open (not blocking: moderate, or axe "needs review")

- **`heading-order` (moderate).** Game cards use `<h3>` directly under the page `<h1>` on `/`, `/games`, `/rankings`, `/wishlist` and `/backlog`. Fixing it means changing card headings and their CSS across pages, so it is left for a separate issue.
- **`label-content-name-mismatch` (needs review).** The star rating buttons show "★" but are named "Rate N stars". This is acceptable for a symbol-only button. The screen-reader pass should confirm the names make sense.
- **Repeated link text.** Every game card has a "View details" link. Each one sits inside an article with the game's title, but a screen reader's links list shows them all as "View details". Check this in the manual pass.
- **Overlapped elements.** On small screens axe could not determine contrast for a few overlapped elements (ranking row buttons, a form hint). Check these by eye on a phone-width window.
- **Not scanned with data:** the Steam library and achievement states (the mock has no Steam account linked), and the Google sign-in button, which comes from Google's SDK.

## 3. Manual screen-reader checklist (NOT YET DONE)

A person must complete this with **NVDA + Firefox or Chrome on Windows** and/or **VoiceOver + Safari on macOS**. Record the date, screen reader, browser and versions, and the result of each item. Fix each failure or file it as its own issue, then close #81.

### Page structure
- [ ] Each page announces a sensible title and a single `<h1>`. The heading list (NVDA `H` / VoiceOver rotor) gives a usable outline.
- [ ] Landmarks: the "Main navigation" nav, `main` and the footer are announced. The "Skip to content" link works.
- [ ] Moving between routes announces the new page (or at least its heading) without having to hunt for it.

### Forms and labels
- [ ] Sign in and register: every field reads its label ("Username or email", "Password", "Confirm password"). The password hint is read as the field's description. Errors (`role="alert"`) are announced when they appear.
- [ ] Game search box, genre, platform and sort selects: each is read with its label.
- [ ] Developer filters: Game, Sort reviews, Written text, Minimum rating, Maximum rating, From and To are each announced with their label and current value. The "N reviews found" status is announced after a change.
- [ ] Edit profile: display name, bio (with its character count), wishlist and activity visibility selects. "Privacy settings saved." is announced.
- [ ] Developer access request and review-removal reason fields: the label is read, the error is read as the description after an empty submit, and the success message is announced.

### Rating input
- [ ] "Choose a rating" is announced as a group, and each star reads "Rate N stars" with its pressed or not-pressed state.
- [ ] After choosing a rating, the selected state is announced. Check whether "pressed" on a single star is clear enough or whether a radio group would read better.
- [ ] Star ratings shown on reviews, the feed and history read as "N out of 5 stars" and not as a row of "black star" characters.

### Progress and status
- [ ] Steam achievement progress ("Steam achievements: 12 / 40 unlocked") on the game page and the library's "N / M unlocked" text are read in full. These are text, not `<progress>` elements. Confirm that is acceptable or add `role="progressbar"` with values.
- [ ] Steam sync status (`role="status"`, `aria-live="polite"`) is announced when a sync starts and when it finishes.
- [ ] "Loading…" and "Checking your session…" statuses are announced and do not repeat endlessly.

### Dialogs
- [ ] Delete account: on open the screen reader announces a dialog named "Delete your account?", reads its description, and lands on the Password (or confirmation) field.
- [ ] The virtual cursor or browse mode cannot wander outside the dialog while it is open (it is `aria-modal="true"`).
- [ ] Escape and Cancel close the dialog, and focus returns to "Delete account…" with the button announced.
- [ ] Inline forms (developer access request, review removal) announce where focus moves on open and on cancel.

### Keyboard sanity in the screen reader
- [ ] Repeat the flows from 1.2 with the screen reader running. Focus mode and browse mode switches must not break Enter or Space on buttons, the rating stars or the selects.
