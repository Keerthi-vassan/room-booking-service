import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, resetDb, call, at, ASHA, BEN, ROOM_1, ROOM_2, ROOM_3 } from "./helpers.js";
import { POST } from "../src/app/api/bookings/route.js";
import { GET as ROOMS } from "../src/app/api/rooms/route.js";
import { GET as SCHEDULE } from "../src/app/api/rooms/[id]/bookings/route.js";

beforeEach(resetDb);
after(() => prisma.$disconnect());

const book = (user, roomId, start, end) =>
  call(POST, { method: "POST", user, body: { roomId, title: "Sync", startAt: start, endAt: end } });
const search = (qs) => call(ROOMS, { path: `/api/rooms?${new URLSearchParams(qs)}` });

test("lists all rooms", async () => {
  const res = await search({});
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 3);
});

test("finds rooms free for a window, excluding booked ones", async () => {
  await book(ASHA, ROOM_1, at(1, 10), at(1, 11));
  const res = await search({ start: at(1, 10, 30), end: at(1, 11, 30) });
  assert.deepEqual(res.body.map((r) => r.id).sort(), [ROOM_2, ROOM_3]);
});

test("a back-to-back booking doesn't make a room look busy", async () => {
  await book(ASHA, ROOM_1, at(1, 10), at(1, 11));
  const res = await search({ start: at(1, 11), end: at(1, 12) });
  assert.equal(res.body.length, 3);
});

test("filters by minimum capacity", async () => {
  const res = await search({ capacity: "5" });
  assert.deepEqual(res.body.map((r) => r.id), [ROOM_3]);
});

test("rejects half a window or a bad window", async () => {
  assert.equal((await search({ start: at(1, 10) })).status, 400);
  assert.equal((await search({ start: at(1, 11), end: at(1, 10) })).status, 400);
});

test("room schedule shows confirmed bookings in range with who booked", async () => {
  await book(ASHA, ROOM_2, at(1, 10), at(1, 11));
  await book(BEN, ROOM_2, at(2, 10), at(2, 11));
  await book(BEN, ROOM_2, at(20, 10), at(20, 11)); // outside default 7 days
  const res = await call(SCHEDULE, { path: "/api/rooms/2/bookings", params: { id: String(ROOM_2) } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map((b) => b.user.name), ["Asha", "Ben"]);
});

test("schedule for an unknown room is 404", async () => {
  const res = await call(SCHEDULE, { path: "/api/rooms/999/bookings", params: { id: "999" } });
  assert.equal(res.status, 404);
});

test("GET /api/users lists users without their emails", async () => {
  const { GET: USERS } = await import("../src/app/api/users/route.js");
  const res = await call(USERS);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, [
    { id: 1, name: "Asha" },
    { id: 2, name: "Ben" },
    { id: 3, name: "Chen" },
  ]);
});
