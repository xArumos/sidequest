# Decisions

Product and technical decisions the team has made, with the reasoning, so they aren't reopened by accident. Newest first.

## D2. One-way follows instead of two-way friends (PBI-30)

**Decision:** players follow each other one way, like Letterboxd. Following needs no approval, and "followers" is the audience for the `followers` privacy level.

**Why:** PBI-30 says follow/unfollow. One-way follows need no request/accept flow, and the privacy controls (PBI-29, PBI-31) can still limit what non-followers see. TC-FRIEND-01 tests follows instead of friend requests.

**Where:** `database/models/Follow.js`, `server/src/users.js`, `server/src/visibility.js`.

## D1. Ratings are whole stars, 1 to 5 (#95)

**Decision:** a rating is a whole number from 1 to 5. There are no half stars and no 0.

**Why:**
- The Review model, the API validation, the rating input and the test cases were all built for whole numbers 1–5 in Sprint 1.
- The project overview's proposal of 0.5–5 in half steps was never adopted.
- Five whole stars are easier to use with a keyboard and a screen reader, and averages still show one decimal place.

**Where it's enforced:**
- `database/models/Review.js`: `rating` has min 1 and max 5 and must be an integer.
- The server's log validation (`server/src/logs.js`) rejects anything else with `400`.
- `frontend/src/components/RatingInput.jsx` offers 1–5.
- TC-RATE-02 in `docs/test-cases.md` treats 0, -1, 5.4 and 6 as invalid.

**Changing it later:** half stars would need a schema migration (doubling stored values, or allowing decimals), new validation, a new input, and an update to TC-RATE-02.
