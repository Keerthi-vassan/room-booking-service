import { prisma } from "../../../../lib/db.js";
import { route, json, notFound, forbidden, conflict } from "../../../../lib/http.js";
import { requireUser } from "../../../../lib/auth.js";
import { parseId } from "../../../../lib/validate.js";

// GET /api/booking-series/:id -> the series and its weeks
export const GET = route(async (request, { params }) => {
  await requireUser(request);
  const id = parseId((await params).id, "id");
  const series = await prisma.bookingSeries.findUnique({
    where: { id },
    include: { bookings: { orderBy: { startAt: "asc" } } },
  });
  if (!series) throw notFound("Series");
  return json(series);
});

// DELETE /api/booking-series/:id -> cancel every week that hasn't started yet.
// Past weeks stay as history.
export const DELETE = route(async (request, { params }) => {
  const user = await requireUser(request);
  const id = parseId((await params).id, "id");

  const series = await prisma.bookingSeries.findUnique({ where: { id } });
  if (!series) throw notFound("Series");
  if (series.userId !== user.id) throw forbidden("You can only cancel your own series");

  const { count } = await prisma.booking.updateMany({
    where: { seriesId: id, status: "CONFIRMED", startAt: { gt: new Date() } },
    data: { status: "CANCELLED" },
  });
  if (count === 0) throw conflict("NOTHING_TO_CANCEL", "No upcoming weeks left to cancel in this series");
  return json({ seriesId: id, cancelled: count });
});
