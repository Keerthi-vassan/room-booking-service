import { prisma } from "../../../../lib/db.js";
import { route, json, readJson, notFound, forbidden, conflict, badRequest } from "../../../../lib/http.js";
import { requireUser } from "../../../../lib/auth.js";
import { parseId, parseTime, parseTitle, checkWindow } from "../../../../lib/validate.js";
import { assertRoomExists, findConflict, roomUnavailable } from "../../../../lib/bookings.js";

// Loads a booking and checks the caller may change it.
async function loadOwnBooking(id, user) {
  const booking = await prisma.booking.findUnique({ where: { id } });
  if (!booking) throw notFound("Booking");
  if (booking.userId !== user.id) throw forbidden("You can only change your own bookings");
  if (booking.status !== "CONFIRMED") throw conflict("BOOKING_CANCELLED", "This booking is cancelled");
  return booking;
}

// GET /api/bookings/:id
export const GET = route(async (request, { params }) => {
  await requireUser(request);
  const id = parseId((await params).id, "id");
  const booking = await prisma.booking.findUnique({
    where: { id },
    include: { room: { select: { id: true, name: true } } },
  });
  if (!booking) throw notFound("Booking");
  return json(booking);
});

// PATCH /api/bookings/:id  { roomId?, title?, startAt?, endAt? }
// Reschedule, move to another room, or rename. Fields left out keep their value.
export const PATCH = route(async (request, { params }) => {
  const user = await requireUser(request);
  const id = parseId((await params).id, "id");
  const body = await readJson(request);

  const fields = ["roomId", "title", "startAt", "endAt"].filter((f) => body[f] !== undefined);
  if (fields.length === 0) throw badRequest("Send at least one of roomId, title, startAt, endAt");

  const existing = await loadOwnBooking(id, user);
  if (existing.startAt <= new Date()) {
    throw conflict("BOOKING_STARTED", "A booking that has already started can't be changed");
  }

  const roomId = body.roomId !== undefined ? parseId(body.roomId, "roomId") : existing.roomId;
  const title = body.title !== undefined ? parseTitle(body.title) : existing.title;
  const startAt = body.startAt !== undefined ? parseTime(body.startAt, "startAt") : existing.startAt;
  const endAt = body.endAt !== undefined ? parseTime(body.endAt, "endAt") : existing.endAt;
  checkWindow(startAt, endAt);
  if (roomId !== existing.roomId) await assertRoomExists(prisma, roomId);

  // Exclude this booking itself, so shortening or nudging it isn't a "clash".
  const clash = await findConflict(prisma, roomId, startAt, endAt, id);
  if (clash) throw roomUnavailable([clash]);

  // Conditional update: only applies if nobody changed or cancelled the booking
  // since we read it (updatedAt acts as a version number).
  const { count } = await prisma.booking.updateMany({
    where: { id, userId: user.id, status: "CONFIRMED", updatedAt: existing.updatedAt },
    data: { roomId, title, startAt, endAt },
  });
  if (count === 0) {
    throw conflict("BOOKING_CHANGED", "The booking was changed by another request; reload and retry");
  }
  return json(await prisma.booking.findUnique({ where: { id } }));
});

// DELETE /api/bookings/:id  -> cancel (soft delete, keeps history)
export const DELETE = route(async (request, { params }) => {
  const user = await requireUser(request);
  const id = parseId((await params).id, "id");

  // One conditional update; if it matched nothing, work out why.
  const { count } = await prisma.booking.updateMany({
    where: { id, userId: user.id, status: "CONFIRMED", endAt: { gt: new Date() } },
    data: { status: "CANCELLED" },
  });
  if (count === 0) {
    const existing = await loadOwnBooking(id, user); // throws 404 / 403 / 409
    if (existing.endAt <= new Date()) {
      throw conflict("BOOKING_ENDED", "A booking that has already ended can't be cancelled");
    }
    throw conflict("BOOKING_CHANGED", "The booking was changed by another request; reload and retry");
  }
  return json(await prisma.booking.findUnique({ where: { id } }));
});
