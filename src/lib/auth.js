import { prisma } from "./db.js";
import { HttpError } from "./http.js";

// Authentication is out of scope (see README assumptions). The caller says who
// they are with an X-User-Id header, and we check that user exists.
// Identity is never read from the request body.
export async function requireUser(request) {
  const raw = request.headers.get("x-user-id");
  if (!raw || !/^\d+$/.test(raw)) {
    throw new HttpError(401, "UNAUTHENTICATED", "Send your user id in the X-User-Id header");
  }
  const user = await prisma.user.findUnique({ where: { id: Number(raw) } });
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Unknown user");
  return user;
}
