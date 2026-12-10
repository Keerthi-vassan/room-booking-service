import { prisma } from "../../../lib/db.js";
import { route, json, readJson } from "../../../lib/http.js";
import { requireUser } from "../../../lib/auth.js";
import { parseId, parseTime, parseTitle, checkWindow } from "../../../lib/validate.js";
import { assertRoomExists, findConflict, roomUnavailable } from "../../../lib/bookings.js";

// POST /api/bookings  { roomId, title, startAt, endAt }
export const POST = route(async (request) => {
  const user = await requireUser(request);
  const body = await readJson(request);

  const roomId = parseId(body.roomId, "roomId");
  const title = parseTitle(body.title);
  const startAt = parseTime(body.startAt, "startAt");
  const endAt = parseTime(body.endAt, "endAt");
  checkWindow(startAt, endAt);

  await assertRoomExists(prisma, roomId);

  const clash = await findConflict(prisma, roomId, startAt, endAt);
  if (clash) throw roomUnavailable([clash]);

  // If another request books the same slot between the check above and this
  // insert, the exclusion constraint rejects it and route() returns 409.
  const booking = await prisma.booking.create({
    data: { roomId, userId: user.id, title, startAt, endAt },
  });
  return json(booking, 201);
});
