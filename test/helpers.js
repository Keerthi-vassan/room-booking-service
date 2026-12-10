import { prisma } from "../src/lib/db.js";
import { seed } from "../prisma/seed.js";

export { prisma };

// Seeded ids (RESTART IDENTITY makes them predictable).
export const ASHA = 1, BEN = 2, CHEN = 3;
export const FOCUS_POD = 1, HUDDLE = 2, BOARDROOM = 3;

export async function resetDb() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "bookings", "booking_series", "rooms", "users" RESTART IDENTITY CASCADE',
  );
  await seed(prisma);
}

// Calls a route handler directly with a real Request, the same way Next does.
export async function call(handler, { method = "GET", path = "/", user, body, params = {} } = {}) {
  const headers = { "content-type": "application/json" };
  if (user !== undefined) headers["x-user-id"] = String(user);
  const request = new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const response = await handler(request, { params: Promise.resolve(params) });
  return { status: response.status, body: await response.json() };
}

// An ISO time `days` from now at hh:mm UTC. Always in the future for days >= 1.
export function at(days, hour, minute = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}
