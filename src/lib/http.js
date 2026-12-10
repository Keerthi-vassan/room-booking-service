// Small helpers shared by every route handler: JSON responses, a typed
// HttpError, and one place that turns any thrown error into a response.

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new HttpError(400, "BAD_REQUEST", message, details);
export const notFound = (what) => new HttpError(404, "NOT_FOUND", `${what} not found`);
export const forbidden = (message) => new HttpError(403, "FORBIDDEN", message);
export const conflict = (code, message, details) => new HttpError(409, code, message, details);

export function json(data, status = 200) {
  return Response.json(data, { status });
}

// Postgres raises SQLSTATE 23P01 when the bookings_no_overlap exclusion
// constraint rejects a row. This is the real guard against double-booking:
// two requests can both pass the app's pre-check at the same moment, but only
// one insert can win. The loser must become a 409, not a 500.
export function isOverlapViolation(err) {
  // With the pg driver adapter, Prisma wraps the Postgres error as
  // PrismaClientKnownRequestError (P2039) and puts the SQLSTATE here:
  const cause = err?.meta?.driverAdapterError?.cause;
  return cause?.code === "23P01" && String(cause.message).includes("bookings_no_overlap");
}

// Wraps a route handler so it can just `throw` an HttpError.
export function route(handler) {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (err) {
      if (err instanceof HttpError) {
        const body = { error: { code: err.code, message: err.message } };
        if (err.details !== undefined) body.error.details = err.details;
        return json(body, err.status);
      }
      if (isOverlapViolation(err)) {
        return json(
          { error: { code: "ROOM_UNAVAILABLE", message: "The room is already booked for that time" } },
          409,
        );
      }
      console.error(err);
      return json({ error: { code: "INTERNAL", message: "Internal server error" } }, 500);
    }
  };
}

export async function readJson(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Request body must be a JSON object");
  }
  return body;
}
