import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, resetDb, call, at, ASHA, BEN, FOCUS_POD, BOARDROOM } from "./helpers.js";
import { POST as BOOK } from "../src/app/api/bookings/route.js";
import { GET as MINE } from "../src/app/api/bookings/me/route.js";
import { PATCH, DELETE } from "../src/app/api/bookings/[id]/route.js";
import { GET as SCHEDULE } from "../src/app/api/rooms/[id]/bookings/route.js";
import { POST as SERIES } from "../src/app/api/booking-series/route.js";
import { GET as GET_SERIES, DELETE as CANCEL_SERIES } from "../src/app/api/booking-series/[id]/route.js";

beforeEach(resetDb);
after(() => prisma.$disconnect());

const MIN = 60 * 1000;
const minutesFromNow = (m) => new Date(Date.now() + m * MIN);

// The API refuses to create bookings in the past, so tests that need a booking
// that has started or ended insert it straight into the database.
const insertBooking = (startAt, endAt, extra = {}) =>
  prisma.booking.create({
    data: { roomId: FOCUS_POD, userId: ASHA, title: "Sync", startAt, endAt, ...extra },
  });

// Temporarily replaces a method on a Prisma model (node:test's mock.method
// can't wrap them: they aren't plain own properties). Restored after the test.
function stub(t, obj, name, impl) {
  const real = obj[name];
  const restore = () => { obj[name] = real; };
  obj[name] = impl(real, restore);
  t.after(restore);
}

const book = (user, body) => call(BOOK, { method: "POST", user, body });
const patch = (user, id, body) => call(PATCH, { method: "PATCH", user, params: { id: String(id) }, body });
const cancel = (user, id) => call(DELETE, { method: "DELETE", user, params: { id: String(id) } });

// ---------------------------------------------------------------------------
// Bookings that have started or ended
// ---------------------------------------------------------------------------

test("a booking that has already started can't be changed (409 BOOKING_STARTED)", async () => {
  const b = await insertBooking(minutesFromNow(-30), minutesFromNow(30));
  const res = await patch(ASHA, b.id, { title: "Renamed" });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "BOOKING_STARTED");
});

test("a booking in progress can still be cancelled (frees the rest of the slot)", async () => {
  const b = await insertBooking(minutesFromNow(-30), minutesFromNow(30));
  const res = await cancel(ASHA, b.id);
  assert.equal(res.status, 200);
  assert.equal(res.body.status, "CANCELLED");
});

test("a booking that has already ended can't be cancelled (409 BOOKING_ENDED)", async () => {
  const b = await insertBooking(minutesFromNow(-120), minutesFromNow(-60));
  const res = await cancel(ASHA, b.id);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "BOOKING_ENDED");
  const after = await prisma.booking.findUnique({ where: { id: b.id } });
  assert.equal(after.status, "CONFIRMED"); // history untouched
});

test("my bookings leaves out bookings that have already ended", async () => {
  await insertBooking(minutesFromNow(-120), minutesFromNow(-60)); // ended
  await insertBooking(minutesFromNow(-30), minutesFromNow(30)); // in progress
  const res = await call(MINE, { user: ASHA });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
});

// ---------------------------------------------------------------------------
// Concurrent changes to the same booking
// ---------------------------------------------------------------------------

test("an edit loses with 409 BOOKING_CHANGED if the booking changed after it was read", async (t) => {
  const { body: b } = await book(ASHA, { roomId: FOCUS_POD, title: "Sync", startAt: at(1, 10), endAt: at(1, 11) });

  // Simulate a second request landing in between: right after the handler
  // reads the booking, someone else renames it (which bumps updatedAt).
  stub(t, prisma.booking, "findUnique", (real, restore) => async (args) => {
    restore(); // only intercept the first read
    const row = await real.call(prisma.booking, args);
    await prisma.booking.update({ where: { id: b.id }, data: { title: "Other request won" } });
    return row; // the handler now holds a stale copy
  });

  const res = await patch(ASHA, b.id, { title: "My change" });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "BOOKING_CHANGED");
  const stored = await prisma.booking.findUnique({ where: { id: b.id } });
  assert.equal(stored.title, "Other request won"); // not silently overwritten
});

test("cancel reports 409 BOOKING_CHANGED if its conditional update matched nothing for no visible reason", async (t) => {
  const { body: b } = await book(ASHA, { roomId: FOCUS_POD, title: "Sync", startAt: at(1, 10), endAt: at(1, 11) });
  // Force the race branch: the conditional update matches 0 rows, yet a re-read
  // shows the booking confirmed, owned and not ended.
  stub(t, prisma.booking, "updateMany", (_real, restore) => async () => {
    restore();
    return { count: 0 };
  });
  const res = await cancel(ASHA, b.id);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "BOOKING_CHANGED");
});

// ---------------------------------------------------------------------------
// Input limits
// ---------------------------------------------------------------------------

test("moving a booking to a room that doesn't exist is 404", async () => {
  const { body: b } = await book(ASHA, { roomId: FOCUS_POD, title: "Sync", startAt: at(1, 10), endAt: at(1, 11) });
  const res = await patch(ASHA, b.id, { roomId: 999 });
  assert.equal(res.status, 404);
  const stored = await prisma.booking.findUnique({ where: { id: b.id } });
  assert.equal(stored.roomId, FOCUS_POD);
});

test("title: 200 characters is fine, 201 is 400, and whitespace is trimmed", async () => {
  const base = { roomId: FOCUS_POD, startAt: at(1, 10), endAt: at(1, 11) };
  assert.equal((await book(ASHA, { ...base, title: "x".repeat(201) })).status, 400);
  const ok = await book(ASHA, { ...base, title: "  " + "x".repeat(200) + "  " });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.title, "x".repeat(200));
});

test("room schedule: a 90-day range is allowed, 91 days is 400", async () => {
  const from = at(1, 0);
  const to = (days) => new Date(new Date(from).getTime() + days * 24 * 60 * MIN).toISOString();
  const get = (days) =>
    call(SCHEDULE, {
      path: `/api/rooms/1/bookings?${new URLSearchParams({ from, to: to(days) })}`,
      params: { id: "1" },
    });
  assert.equal((await get(90)).status, 200);
  const res = await get(91);
  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /90 days/);
});

test("a weekly booking a week or longer is 400 (it would overlap its own next week)", async () => {
  const start = at(1, 9);
  const plus = (ms) => new Date(new Date(start).getTime() + ms).toISOString();
  const WEEK = 7 * 24 * 60 * MIN;
  const series = (endAt) =>
    call(SERIES, {
      method: "POST", user: ASHA,
      body: { roomId: BOARDROOM, title: "Long", startAt: start, endAt, weeks: 2 },
    });
  assert.equal((await series(plus(WEEK))).status, 400);
  assert.equal((await series(plus(WEEK + 60 * MIN))).status, 400);
  assert.equal((await series(plus(WEEK - 60 * MIN))).status, 201); // just under a week is fine
});

// ---------------------------------------------------------------------------
// GET /api/booking-series/:id, and cancelling a series that's partly in the past
// ---------------------------------------------------------------------------

test("GET a series returns it with its weeks in order", async () => {
  const { body: s } = await call(SERIES, {
    method: "POST", user: ASHA,
    body: { roomId: BOARDROOM, title: "Weekly", startAt: at(1, 9), endAt: at(1, 10), weeks: 3 },
  });
  const res = await call(GET_SERIES, { user: BEN, params: { id: String(s.id) } }); // anyone can view
  assert.equal(res.status, 200);
  assert.equal(res.body.title, "Weekly");
  assert.deepEqual(res.body.bookings.map((b) => b.startAt), [at(1, 9), at(8, 9), at(15, 9)]);
});

test("GET a series: unknown is 404, no user is 401", async () => {
  assert.equal((await call(GET_SERIES, { user: ASHA, params: { id: "999" } })).status, 404);
  assert.equal((await call(GET_SERIES, { params: { id: "1" } })).status, 401);
});

test("cancelling a series leaves weeks that already happened untouched", async () => {
  const WEEK = 7 * 24 * 60 * MIN;
  // Week 1 was a week ago; weeks 2 and 3 start in 1 hour and in 1 week + 1 hour.
  const firstStart = Date.now() - WEEK + 60 * MIN;
  const s = await prisma.bookingSeries.create({
    data: {
      roomId: BOARDROOM, userId: ASHA, title: "Weekly", weeks: 3,
      bookings: {
        create: [0, 1, 2].map((i) => ({
          roomId: BOARDROOM, userId: ASHA, title: "Weekly",
          startAt: new Date(firstStart + i * WEEK),
          endAt: new Date(firstStart + i * WEEK + 30 * MIN),
        })),
      },
    },
    include: { bookings: { orderBy: { startAt: "asc" } } },
  });

  const res = await call(CANCEL_SERIES, { method: "DELETE", user: ASHA, params: { id: String(s.id) } });
  assert.equal(res.status, 200);
  assert.equal(res.body.cancelled, 2);
  const past = await prisma.booking.findUnique({ where: { id: s.bookings[0].id } });
  assert.equal(past.status, "CONFIRMED");
});
