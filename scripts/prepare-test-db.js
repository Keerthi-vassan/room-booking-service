// Applies migrations to the test database before the tests run.
import { execSync } from "node:child_process";

execSync("npx prisma migrate deploy", {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
});
