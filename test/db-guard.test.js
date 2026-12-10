import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, resetDb, at, ASHA, BEN, FOCUS_POD } from "./helpers.js";
import { route, isOverlapViolation } from "../src/lib/http.js";

beforeEach(resetDb);
after(() => prisma.$disconnect());

// The app pre-checks for clashes, but under a race two requests can both pass
// that check. These tests skip the pre-check and go straight to the database,
// to prove the exclusion constraint is the real guard and becomes a 409.

const data = (userId, start, end) => ({
  roomId: FOCUS_POD, userId, title: "Sync", startAt: new Date(start), endAt: new Date(end),
});

test("Postgres rejects an overlapping insert, and we recognise the error", async () => {
  await prisma.booking.create({ data: data(ASHA, at(1, 10), at(1, 11)) });
  await assert.rejects(
    prisma.booking.create({ data: data(BEN, at(1, 10, 30), at(1, 11, 30)) }),
    (err) => isOverlapViolation(err),
  );
});

test("route() turns that database rejection into a 409, not a 500", async () => {
  await prisma.booking.create({ data: data(ASHA, at(1, 10), at(1, 11)) });
  const handler = route(async () => {
    await prisma.booking.create({ data: data(BEN, at(1, 10, 30), at(1, 11, 30)) });
  });
  const res = await handler(new Request("http://localhost/"), {});
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, "ROOM_UNAVAILABLE");
});

test("the database allows back-to-back and overlaps with cancelled bookings", async () => {
  await prisma.booking.create({ data: data(ASHA, at(1, 10), at(1, 11)) });
  await prisma.booking.create({ data: data(BEN, at(1, 11), at(1, 12)) });
  await prisma.booking.create({ data: { ...data(BEN, at(1, 10), at(1, 11)), status: "CANCELLED" } });
  assert.equal(await prisma.booking.count(), 3);
});

test("other database errors are not mistaken for a clash", async () => {
  await assert.rejects(
    prisma.booking.create({ data: data(ASHA, at(1, 11), at(1, 10)) }), // violates end > start
    (err) => !isOverlapViolation(err),
  );
});
