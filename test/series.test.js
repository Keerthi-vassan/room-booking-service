import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, resetDb, call, at, ASHA, BEN, BOARDROOM } from "./helpers.js";
import { POST as BOOK } from "../src/app/api/bookings/route.js";
import { DELETE as CANCEL_ONE } from "../src/app/api/bookings/[id]/route.js";
import { POST, } from "../src/app/api/booking-series/route.js";
import { DELETE } from "../src/app/api/booking-series/[id]/route.js";

beforeEach(resetDb);
after(() => prisma.$disconnect());

const weekly = (user, weeks, start = at(1, 9), end = at(1, 10)) =>
  call(POST, {
    method: "POST", user,
    body: { roomId: BOARDROOM, title: "Team weekly", startAt: start, endAt: end, weeks },
  });

test("books every week of a series at the same time", async () => {
  const res = await weekly(ASHA, 4);
  assert.equal(res.status, 201);
  assert.equal(res.body.bookings.length, 4);
  const starts = res.body.bookings.map((b) => b.startAt);
  assert.deepEqual(starts, [at(1, 9), at(8, 9), at(15, 9), at(22, 9)]);
  assert.ok(res.body.bookings.every((b) => b.seriesId === res.body.id));
});

test("all-or-nothing: a clash in week 3 books nothing and lists the clash", async () => {
  const blocker = await call(BOOK, {
    method: "POST", user: BEN,
    body: { roomId: BOARDROOM, title: "Offsite", startAt: at(15, 9, 30), endAt: at(15, 11) },
  });
  const res = await weekly(ASHA, 4);
  assert.equal(res.status, 409);
  assert.deepEqual(res.body.error.details.conflicts.map((c) => c.id), [blocker.body.id]);
  assert.equal(await prisma.booking.count(), 1); // only Ben's
  assert.equal(await prisma.bookingSeries.count(), 0);
});

test("validates weeks", async () => {
  assert.equal((await weekly(ASHA, 0)).status, 400);
  assert.equal((await weekly(ASHA, 53)).status, 400);
  assert.equal((await weekly(ASHA, "two")).status, 400);
});

test("one week of a series can be cancelled on its own", async () => {
  const { body: s } = await weekly(ASHA, 3);
  const res = await call(CANCEL_ONE, { method: "DELETE", user: ASHA, params: { id: String(s.bookings[1].id) } });
  assert.equal(res.status, 200);
  assert.equal(await prisma.booking.count({ where: { status: "CONFIRMED" } }), 2);
});

test("cancelling a series cancels its upcoming weeks; only the owner can", async () => {
  const { body: s } = await weekly(ASHA, 3);
  const params = { id: String(s.id) };
  assert.equal((await call(DELETE, { method: "DELETE", user: BEN, params })).status, 403);
  const res = await call(DELETE, { method: "DELETE", user: ASHA, params });
  assert.equal(res.status, 200);
  assert.equal(res.body.cancelled, 3);
  assert.equal(await prisma.booking.count({ where: { status: "CONFIRMED" } }), 0);
  assert.equal((await call(DELETE, { method: "DELETE", user: ASHA, params })).status, 409);
});

test("unknown series is 404", async () => {
  assert.equal((await call(DELETE, { method: "DELETE", user: ASHA, params: { id: "999" } })).status, 404);
});
