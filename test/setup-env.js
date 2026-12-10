// Loaded with --import before any test file, so every module (including
// src/lib/db.js) talks to the test database, never the dev one.
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is not set (copy .env.example to .env)");
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
