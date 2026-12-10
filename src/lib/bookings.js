import { notFound, conflict } from "./http.js";

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// Prisma filter for confirmed bookings overlapping [start, end).
// Half-open: a booking ending at 11:00 does not clash with one starting at 11:00.
export function overlaps(startAt, endAt) {
  return { status: "CONFIRMED", startAt: { lt: endAt }, endAt: { gt: startAt } };
}

export const publicConflict = (b) => ({ id: b.id, startAt: b.startAt, endAt: b.endAt });

// The friendly pre-check: finds a clash so we can return a 409 that says which
// booking is in the way. The database constraint still has the final word.
export async function findConflict(db, roomId, startAt, endAt, excludeId) {
  return db.booking.findFirst({
    where: { roomId, ...overlaps(startAt, endAt), ...(excludeId ? { id: { not: excludeId } } : {}) },
    orderBy: { startAt: "asc" },
  });
}

export function roomUnavailable(conflicts) {
  return conflict(
    "ROOM_UNAVAILABLE",
    "The room is already booked for that time",
    { conflicts: conflicts.map(publicConflict) },
  );
}

export async function assertRoomExists(db, roomId) {
  const room = await db.room.findUnique({ where: { id: roomId } });
  if (!room) throw notFound("Room");
  return room;
}
