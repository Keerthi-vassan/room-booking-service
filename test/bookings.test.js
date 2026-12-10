import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, resetDb, call, at, ASHA, BEN, FOCUS_POD, HUDDLE } from "./helpers.js";
import { POST } from "../src/app/api/bookings/route.js";
import { GET as MINE } from "../src/app/api/bookings/me/route.js";
import { GET as GET_ONE, PATCH, DELETE } from "../src/app/api/bookings/[id]/route.js";

beforeEach(resetDb);
after(() => prisma.$disconnect());

const book = (user, body) => call(POST, { method: "POST", user, body });
const slot = (start, end, roomId = FOCUS_POD) => ({ roomId, title: "Sync", startAt: start, endAt: end });

test("books a free room", async () => {
  const res = await book(ASHA, slot(at(1, 10), at(1, 11)));
  assert.equal(res.status, 201);
  assert.equal(res.body.userId, ASHA);
  assert.equal(res.body.status, "CONFIRMED");
});

test("rejects an overlapping booking with 409 and names the clash", async () => {
  const first = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const res = await book(BEN, slot(at(1, 10, 30), at(1, 11, 30)));
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "ROOM_UNAVAILABLE");
  assert.equal(res.body.error.details.conflicts[0].id, first.body.id);
});

test("allows back-to-back bookings (half-open intervals)", async () => {
  assert.equal((await book(ASHA, slot(at(1, 10), at(1, 11)))).status, 201);
  assert.equal((await book(BEN, slot(at(1, 11), at(1, 12)))).status, 201);
  assert.equal((await book(BEN, slot(at(1, 9), at(1, 10)))).status, 201);
});

test("the same time in a different room is fine", async () => {
  await book(ASHA, slot(at(1, 10), at(1, 11), FOCUS_POD));
  assert.equal((await book(BEN, slot(at(1, 10), at(1, 11), HUDDLE))).status, 201);
});

test("concurrent requests for the same slot: exactly one wins, the rest get 409", async () => {
  const results = await Promise.all(
    Array.from({ length: 8 }, () => book(ASHA, slot(at(2, 14), at(2, 15)))),
  );
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409, 409, 409, 409, 409, 409, 409]);
  assert.equal(await prisma.booking.count(), 1);
});

test("validates input", async () => {
  const cases = [
    [slot(at(1, 11), at(1, 10)), /endAt must be after startAt/],
    [slot(at(-1, 10), at(-1, 11)), /future/],
    [slot("2027-01-04T10:00:00", "2027-01-04T11:00:00"), /timezone/],
    [{ ...slot(at(1, 10), at(1, 11)), title: "  " }, /title/],
    [{ ...slot(at(1, 10), at(1, 11)), roomId: "abc" }, /roomId/],
  ];
  for (const [body, message] of cases) {
    const res = await book(ASHA, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.body.error.message, message);
  }
  assert.equal((await book(ASHA, "not json")).status, 400);
});

test("unknown room is 404, missing or unknown user is 401", async () => {
  assert.equal((await book(ASHA, slot(at(1, 10), at(1, 11), 999))).status, 404);
  assert.equal((await book(undefined, slot(at(1, 10), at(1, 11)))).status, 401);
  assert.equal((await book(999, slot(at(1, 10), at(1, 11)))).status, 401);
});

test("reschedules into a free slot, and can overlap its own old time", async () => {
  const { body: b } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const res = await call(PATCH, {
    method: "PATCH", user: ASHA, params: { id: String(b.id) },
    body: { startAt: at(1, 10, 30), endAt: at(1, 11, 30) },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.startAt, at(1, 10, 30));
});

test("rescheduling into someone else's slot is 409", async () => {
  await book(BEN, slot(at(1, 12), at(1, 13)));
  const { body: b } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const res = await call(PATCH, {
    method: "PATCH", user: ASHA, params: { id: String(b.id) },
    body: { startAt: at(1, 12, 30), endAt: at(1, 13, 30) },
  });
  assert.equal(res.status, 409);
});

test("can move a booking to another room", async () => {
  const { body: b } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const res = await call(PATCH, {
    method: "PATCH", user: ASHA, params: { id: String(b.id) }, body: { roomId: HUDDLE },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.roomId, HUDDLE);
});

test("only the owner can change or cancel; others get 403", async () => {
  const { body: b } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const params = { id: String(b.id) };
  assert.equal((await call(PATCH, { method: "PATCH", user: BEN, params, body: { title: "x" } })).status, 403);
  assert.equal((await call(DELETE, { method: "DELETE", user: BEN, params })).status, 403);
});

test("cancelling frees the slot; cancelling twice is 409", async () => {
  const { body: b } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const params = { id: String(b.id) };
  const res = await call(DELETE, { method: "DELETE", user: ASHA, params });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, "CANCELLED");
  assert.equal((await book(BEN, slot(at(1, 10), at(1, 11)))).status, 201);
  assert.equal((await call(DELETE, { method: "DELETE", user: ASHA, params })).status, 409);
});

test("a cancelled booking can't be edited", async () => {
  const { body: b } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const params = { id: String(b.id) };
  await call(DELETE, { method: "DELETE", user: ASHA, params });
  const res = await call(PATCH, { method: "PATCH", user: ASHA, params, body: { title: "x" } });
  assert.equal(res.status, 409);
});

test("unknown booking is 404; empty PATCH is 400", async () => {
  assert.equal((await call(GET_ONE, { user: ASHA, params: { id: "999" } })).status, 404);
  const { body: b } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  const res = await call(PATCH, { method: "PATCH", user: ASHA, params: { id: String(b.id) }, body: {} });
  assert.equal(res.status, 400);
});

test("GET /bookings/me lists only my upcoming confirmed bookings", async () => {
  await book(ASHA, slot(at(2, 10), at(2, 11)));
  const { body: cancelled } = await book(ASHA, slot(at(1, 10), at(1, 11)));
  await call(DELETE, { method: "DELETE", user: ASHA, params: { id: String(cancelled.id) } });
  await book(BEN, slot(at(3, 10), at(3, 11)));
  const res = await call(MINE, { user: ASHA });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
  assert.equal(res.body[0].room.name, "Focus Pod");
});
