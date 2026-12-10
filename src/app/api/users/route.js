import { prisma } from "../../../lib/db.js";
import { route, json } from "../../../lib/http.js";

// GET /api/users -> everyone in the office (used by the demo UI's user picker,
// since there's no login; see README assumptions).
export const GET = route(async () => {
  const users = await prisma.user.findMany({
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });
  return json(users);
});
