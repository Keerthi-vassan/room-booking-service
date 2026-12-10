# Room Booking Service

A backend service for finding a free meeting room, booking it, changing or cancelling the booking, and booking the same room every week in one go.

**Stack:** Next.js 16 (App Router route handlers, JavaScript) · PostgreSQL 17 · Prisma 7 · Node's built-in test runner.

---

## Setup

Requirements: Node.js 22 or later, and Docker (for Postgres).

```bash
npm install                 # also runs `prisma generate`
cp .env.example .env
npm run db:up               # starts Postgres on localhost:5432 (dev + test databases)
npm run db:migrate          # applies migrations to the dev database
npm run db:seed             # adds 3 users and 3 rooms
npm run dev                 # http://localhost:3000
```

Run the tests (uses the separate `room_booking_test` database and migrates it first):

```bash
npm test
```

> If you already have Postgres running elsewhere, skip `db:up` and point `DATABASE_URL` / `TEST_DATABASE_URL` in `.env` at it. The test database must exist.

### Seed data

| Users (`X-User-Id`) | Rooms (`id`: name, capacity) |
|---|---|
| 1 Asha · 2 Ben · 3 Chen | 1: Focus Pod, 2 · 2: Huddle, 4 · 3: Boardroom, 12 |

---

## Assumptions

Clarified with the interviewer:
- **Anyone can book any room.** There are no roles for booking.

Assumed (open questions I made a call on):
- **No login system.** The caller identifies themselves with an `X-User-Id` header, which must be an existing user. Identity is never taken from the request body. Real auth (session/JWT) would replace one function, `requireUser`.
- **Only the person who made a booking can change or cancel it.** Anyone can view rooms, schedules and bookings.
- **A weekly series is all-or-nothing.** If any week clashes, nothing is booked and the response lists every clashing week, so the caller can pick another room or time instead of ending up with gaps.
- **A series is 1–52 weeks.** Each week can be cancelled on its own, or the whole series at once. Changing time/room is done per booking. There is no "edit this and all future weeks".
- **One office, one time zone, no daylight saving.** Times are stored in UTC and weeks are exactly 7 × 24 h apart. With DST, a series would need to be generated in the office's local time zone instead.
- **Times must include a timezone** (`2027-01-04T10:00:00Z` or `+04:00`). A time without one is ambiguous, so it's rejected.
- **No business-hours, slot-size or maximum-length rules.** Bookings must be in the future and end after they start. A booking that has started can't be changed. One that has ended can't be cancelled.
- **Cancel is a soft delete** (`status = CANCELLED`). History is kept and the slot is freed.

---

## Database design

```
users          (id, name, email UNIQUE)
rooms          (id, name UNIQUE, capacity, floor)
booking_series (id, room_id, user_id, title, weeks, created_at)       CHECK weeks 1..52
bookings       (id, room_id, user_id, series_id NULL, title,
                start_at, end_at  timestamptz,
                status CONFIRMED | CANCELLED, created_at, updated_at)
                CHECK end_at > start_at
                EXCLUDE no two CONFIRMED bookings of a room overlap
                INDEX (room_id, start_at), INDEX (user_id, start_at)
```

- **Half-open intervals `[start, end)`.** Two bookings clash when `a.start < b.end AND b.start < a.end`, so 10:00–11:00 and 11:00–12:00 don't clash.
- **The database prevents double-booking**, not just the app. An exclusion constraint (`btree_gist`) rejects any confirmed booking that overlaps another in the same room:
  ```sql
  EXCLUDE USING gist (room_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)
  WHERE (status = 'CONFIRMED')
  ```
  A check-then-insert in application code has a race: two requests can both see the slot free and both insert. With the constraint, only one insert can win, even across many server instances. The app still checks first, but only so it can return a helpful 409 naming the clashing booking. Prisma's schema language can't express this constraint, so it's hand-written in the migration (`prisma/migrations/*_init/migration.sql`).
- **Weekly series are stored as one row per week** in `bookings`, linked by `series_id`. The alternative was storing a rule (e.g. RRULE) and expanding it when reading. Storing real rows means availability is one simple query over one table, the exclusion constraint covers every week automatically, and a single week can be moved or cancelled. The cost is more rows (max 52 per series), which is fine at office scale.
- **Changes are conditional updates.** Cancelling is `UPDATE … WHERE id AND user_id AND status = CONFIRMED`. Editing also matches on `updated_at` (an optimistic-lock version), so two simultaneous edits can't silently overwrite each other. The loser gets a 409.

---

## API

All request/response bodies are JSON. Endpoints that change data need the `X-User-Id` header.

| Method | Path | Description |
|---|---|---|
| GET | `/api/rooms` | All rooms |
| GET | `/api/rooms?start=&end=&capacity=` | Rooms free for the whole window (optionally seating at least `capacity`) |
| GET | `/api/rooms/:id/bookings?from=&to=` | A room's confirmed bookings (default: next 7 days, max 90) |
| POST | `/api/bookings` | Book a room: `{ roomId, title, startAt, endAt }` |
| GET | `/api/bookings/me` | My upcoming confirmed bookings |
| GET | `/api/bookings/:id` | One booking |
| PATCH | `/api/bookings/:id` | Change any of `{ roomId, title, startAt, endAt }` |
| DELETE | `/api/bookings/:id` | Cancel a booking |
| POST | `/api/booking-series` | Book weekly: `{ roomId, title, startAt, endAt, weeks }` (first week's times) |
| GET | `/api/booking-series/:id` | A series and its weeks |
| DELETE | `/api/booking-series/:id` | Cancel every upcoming week of a series |

### Status codes

| Code | When |
|---|---|
| 200 / 201 | OK / created |
| 400 | Invalid input (bad JSON, missing field, end before start, past time, time without timezone) |
| 401 | Missing or unknown `X-User-Id` |
| 403 | Changing or cancelling someone else's booking/series |
| 404 | Room, booking or series doesn't exist |
| 409 | Room already booked (`ROOM_UNAVAILABLE`, with `details.conflicts`), booking cancelled/started/ended, or changed concurrently |

Errors always look like:
```json
{ "error": { "code": "ROOM_UNAVAILABLE", "message": "The room is already booked for that time",
             "details": { "conflicts": [{ "id": 5, "startAt": "...", "endAt": "..." }] } } }
```

### Examples

```bash
# Which rooms seating 4+ are free tomorrow 10:00-11:00 UTC?
curl "localhost:3000/api/rooms?start=2027-01-04T10:00:00Z&end=2027-01-04T11:00:00Z&capacity=4"

# Book one
curl -X POST localhost:3000/api/bookings -H 'content-type: application/json' -H 'x-user-id: 1' \
  -d '{"roomId":2,"title":"Design review","startAt":"2027-01-04T10:00:00Z","endAt":"2027-01-04T11:00:00Z"}'

# Plans changed: move it 30 minutes later
curl -X PATCH localhost:3000/api/bookings/1 -H 'content-type: application/json' -H 'x-user-id: 1' \
  -d '{"startAt":"2027-01-04T10:30:00Z","endAt":"2027-01-04T11:30:00Z"}'

# Book the Boardroom every Monday 09:00-10:00 for 10 weeks
curl -X POST localhost:3000/api/booking-series -H 'content-type: application/json' -H 'x-user-id: 3' \
  -d '{"roomId":3,"title":"Team weekly","startAt":"2027-01-04T09:00:00Z","endAt":"2027-01-04T10:00:00Z","weeks":10}'

# Cancel
curl -X DELETE localhost:3000/api/bookings/1 -H 'x-user-id: 1'
```

---

## Project layout

```
prisma/schema.prisma            data model
prisma/migrations/              SQL migrations (incl. hand-written constraints)
prisma/seed.js                  seed users + rooms
src/app/api/**/route.js         route handlers (one file per URL)
src/lib/db.js                   Prisma client
src/lib/http.js                 HttpError, JSON responses, error → status mapping
src/lib/auth.js                 requireUser (X-User-Id)
src/lib/validate.js             input parsing/validation
src/lib/bookings.js             overlap rule and clash pre-check
test/*.test.js                  tests (call route handlers with real Requests against the test DB)
```

---

## Tests

45 tests across five files, run against a real Postgres test database (truncated and re-seeded before each test):

- **bookings**: book, clash (409 naming the clash), back-to-back allowed, other room OK, concurrent requests (exactly one 201), validation, 401/404, reschedule, move room, owner-only (403), cancel frees the slot, cancel twice / edit cancelled (409), my bookings
- **rooms**: list, free-room search, back-to-back doesn't look busy, capacity filter, bad windows, room schedule, unknown room
- **series**: weekly occurrences, all-or-nothing on a week-3 clash (zero rows written), weeks validation, cancel one week, cancel series (owner-only, upcoming weeks)
- **db-guard**: the exclusion constraint itself, and that its error becomes a 409 rather than a 500
- **edge-cases**: editing a booking that has started (409), cancelling one in progress (allowed) or ended (409), ended bookings hidden from "my bookings", a concurrent edit losing with 409 instead of overwriting, moving to a missing room (404), title length 200/201, schedule range 90/91 days, weekly bookings of a week or longer (400), viewing a series, and cancelling a series without touching past weeks

---

## A decision I made while reviewing the agent's work

**What the agent wrote.** To cover the race between "check the slot is free" and "insert", the agent relied on the Postgres exclusion constraint and added `isOverlapViolation(err)` to turn that database error into a 409. It also wrote a test firing 8 identical booking requests at once, asserting exactly one 201 and seven 409s. The test passed.

**Why I didn't accept it as-is.** A passing concurrency test doesn't show *which* code path produced the 409s. I added a temporary log inside the constraint-error branch and re-ran the test. **It fired zero times**: all seven losers had been caught by the app's pre-check, so the race path, the one the whole design depends on, was never exercised. Probing the real Prisma error then showed a second problem. With the `pg` driver adapter, Prisma wraps the error as `P2039` and puts the Postgres code in `err.meta.driverAdapterError.cause.code`, a field the agent's function never checked. It only worked because of a fallback that searched the error *message* text, which would silently break if Prisma reworded it. In that case a real double-booking race would return a **500** instead of a 409.

**What I changed and how I verified it.**
1. Rewrote `isOverlapViolation` to read the actual field (`meta.driverAdapterError.cause.code === "23P01"` *and* the constraint name `bookings_no_overlap`), with no message-text guessing.
2. Added `test/db-guard.test.js`, which skips the pre-check and inserts an overlapping booking straight through Prisma. It asserts that Postgres rejects it, that `isOverlapViolation` recognises it, that `route()` returns **409 `ROOM_UNAVAILABLE`**, and that a *different* constraint error (end before start) is **not** mistaken for a clash.
3. **Mutation check:** I temporarily made `isOverlapViolation` always return `false`. The new tests failed (2 of 4), so they really guard this path. Then I restored it and the full suite passed.

---

## What I'd do next

- Real authentication (SSO/JWT) in place of the `X-User-Id` header.
- Edit "this and all following weeks" of a series. Generate weeks in the office's time zone if DST applies.
- Business rules (office hours, max length, minimum notice), room amenities, pagination on lists.
- Notifications to attendees when a booking changes.
