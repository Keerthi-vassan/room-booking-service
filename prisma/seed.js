import "dotenv/config";
import { prisma } from "../src/lib/db.js";

export const USERS = [
  { name: "Asha", email: "asha@office.test" },
  { name: "Ben", email: "ben@office.test" },
  { name: "Chen", email: "chen@office.test" },
];

export const ROOMS = [
  { name: "Focus Pod", capacity: 2, floor: 1 },
  { name: "Huddle", capacity: 4, floor: 1 },
  { name: "Boardroom", capacity: 12, floor: 2 },
];

// upsert keeps the seed safe to re-run.
export async function seed(db = prisma) {
  for (const u of USERS) {
    await db.user.upsert({ where: { email: u.email }, update: {}, create: u });
  }
  for (const r of ROOMS) {
    await db.room.upsert({ where: { name: r.name }, update: {}, create: r });
  }
}

// Only run when executed directly (`node prisma/seed.js`), not when imported by tests.
if (import.meta.url === `file://${process.argv[1]}`) {
  seed()
    .then(() => console.log(`Seeded ${USERS.length} users and ${ROOMS.length} rooms.`))
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
