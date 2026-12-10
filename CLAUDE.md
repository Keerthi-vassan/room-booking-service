# CLAUDE.md

@AGENTS.md

Room booking backend: Next.js route handlers (JavaScript, ESM), PostgreSQL, Prisma 7 (pinned 7.10.1; the `latest` npm tag is an 8.0 RC with a different CLI). See README.md for design and API.

## Commands
- `npm run db:up` / `db:migrate` / `db:seed`: Postgres in Docker, migrate, seed
- `npm test`: migrates the test DB, then runs `node --test` (serially, real Postgres)
- `npm run lint`, `npm run build`

## Conventions
- Route handlers live in `src/app/api/**/route.js`, wrapped in `route()` from `src/lib/http.js`. Throw `HttpError` helpers; never build error responses by hand.
- Use relative imports (not `@/`), so tests can import route files directly with plain Node.
- Dynamic route `params` is a Promise in this Next.js version: `const { id } = await params`.
- Identity comes only from `requireUser(request)` (X-User-Id header), never from the body.
- Status codes: 400 bad input, 401 no/unknown user, 403 not yours, 404 not found, 409 clash or wrong state.
- State changes are one conditional `updateMany` (`WHERE id AND status ...`); 0 rows means 409.
- Overlap is half-open `[start, end)`. The DB exclusion constraint `bookings_no_overlap` is the real guard; app pre-checks only exist to give a helpful 409.
- Schema changes: edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <change>`. Constraints Prisma can't express go in the migration SQL by hand.
- Every behaviour change gets a test in `test/`. Run `npm test` before calling a change done.
