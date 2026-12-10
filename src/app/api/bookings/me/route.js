import { prisma } from "../../../../lib/db.js";
import { route, json } from "../../../../lib/http.js";
import { requireUser } from "../../../../lib/auth.js";

// GET /api/bookings/me  -> my upcoming confirmed bookings (not yet ended)
export const GET = route(async (request) => {
  const user = await requireUser(request);
  const bookings = await prisma.booking.findMany({
    where: { userId: user.id, status: "CONFIRMED", endAt: { gt: new Date() } },
    include: { room: { select: { id: true, name: true } } },
    orderBy: { startAt: "asc" },
  });
  return json(bookings);
});
