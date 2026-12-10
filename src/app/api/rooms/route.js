import { prisma } from "../../../lib/db.js";
import { route, json, badRequest } from "../../../lib/http.js";
import { parseId, parseTime, checkWindow } from "../../../lib/validate.js";
import { overlaps } from "../../../lib/bookings.js";

// GET /api/rooms                          -> all rooms
// GET /api/rooms?start=..&end=..          -> rooms free for that whole window
// GET /api/rooms?...&capacity=6           -> ...that seat at least 6
// Public read: anyone in the office can look for a room.
export const GET = route(async (request) => {
  const q = new URL(request.url).searchParams;
  const where = {};

  if (q.has("capacity")) where.capacity = { gte: parseId(q.get("capacity"), "capacity") };

  if (q.has("start") || q.has("end")) {
    if (!q.has("start") || !q.has("end")) throw badRequest("Send both start and end, or neither");
    const startAt = parseTime(q.get("start"), "start");
    const endAt = parseTime(q.get("end"), "end");
    checkWindow(startAt, endAt, { requireFuture: false });
    where.bookings = { none: overlaps(startAt, endAt) };
  }

  const rooms = await prisma.room.findMany({ where, orderBy: [{ capacity: "asc" }, { name: "asc" }] });
  return json(rooms);
});
