import { prisma } from "../../../lib/db.js";
import { route, json, readJson, badRequest } from "../../../lib/http.js";
import { requireUser } from "../../../lib/auth.js";
import { parseId, parseTime, parseTitle, checkWindow } from "../../../lib/validate.js";
import { assertRoomExists, overlaps, roomUnavailable, WEEK_MS } from "../../../lib/bookings.js";

const MAX_WEEKS = 52;

// POST /api/booking-series  { roomId, title, startAt, endAt, weeks }
// Books the same room at the same time every week, for `weeks` weeks.
// All-or-nothing: if any week clashes, nothing is booked and the 409 lists
// every clashing week, so the caller can pick another room or time.
export const POST = route(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);

  const roomId = parseId(body.roomId, "roomId");
  const title = parseTitle(body.title);
  const startAt = parseTime(body.startAt, "startAt");
  const endAt = parseTime(body.endAt, "endAt");
  checkWindow(startAt, endAt);
  if (endAt - startAt >= WEEK_MS) throw badRequest("A weekly booking must be shorter than a week");
  const weeks = parseId(body.weeks, "weeks");
  if (weeks > MAX_WEEKS) throw badRequest(`weeks must be between 1 and ${MAX_WEEKS}`);

  await assertRoomExists(prisma, roomId);

  // Week i is the first booking shifted by exactly i * 7 days (UTC).
  const occurrences = Array.from({ length: weeks }, (_, i) => ({
    startAt: new Date(startAt.getTime() + i * WEEK_MS),
    endAt: new Date(endAt.getTime() + i * WEEK_MS),
  }));

  const clashes = await prisma.booking.findMany({
    where: { roomId, OR: occurrences.map((o) => overlaps(o.startAt, o.endAt)) },
    orderBy: { startAt: "asc" },
  });
  if (clashes.length > 0) throw roomUnavailable(clashes);

  // One nested create = one transaction: the series and all its weeks are
  // saved together, or (if the constraint rejects any week) none of them.
  const series = await prisma.bookingSeries.create({
    data: {
      roomId,
      userId: user.id,
      title,
      weeks,
      bookings: {
        create: occurrences.map((o) => ({ roomId, userId: user.id, title, ...o })),
      },
    },
    include: { bookings: { orderBy: { startAt: "asc" } } },
  });
  return json(series, 201);
});
