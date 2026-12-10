import { prisma } from "../../../../../lib/db.js";
import { route, json, badRequest } from "../../../../../lib/http.js";
import { parseId, parseTime, checkWindow } from "../../../../../lib/validate.js";
import { assertRoomExists } from "../../../../../lib/bookings.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 90;

// GET /api/rooms/:id/bookings?from=..&to=..  -> the room's confirmed schedule.
// Defaults to the next 7 days.
export const GET = route(async (request, { params }) => {
  const roomId = parseId((await params).id, "id");
  const q = new URL(request.url).searchParams;

  const from = q.has("from") ? parseTime(q.get("from"), "from") : new Date();
  const to = q.has("to") ? parseTime(q.get("to"), "to") : new Date(from.getTime() + 7 * DAY_MS);
  checkWindow(from, to, { requireFuture: false });
  if (to - from > MAX_RANGE_DAYS * DAY_MS) throw badRequest(`Range can be at most ${MAX_RANGE_DAYS} days`);

  await assertRoomExists(prisma, roomId);
  const bookings = await prisma.booking.findMany({
    where: { roomId, status: "CONFIRMED", startAt: { lt: to }, endAt: { gt: from } },
    select: {
      id: true, title: true, startAt: true, endAt: true, seriesId: true,
      user: { select: { id: true, name: true } },
    },
    orderBy: { startAt: "asc" },
  });
  return json(bookings);
});
