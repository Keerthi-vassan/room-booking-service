import { badRequest } from "./http.js";

// ISO 8601 with an explicit offset ("Z" or "+04:00"). A time without an offset
// is ambiguous (whose local time?), so it is rejected rather than guessed.
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseId(value, field) {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n <= 0) throw badRequest(`${field} must be a positive integer`);
  return n;
}

export function parseTime(value, field) {
  if (typeof value !== "string" || !ISO_WITH_OFFSET.test(value)) {
    throw badRequest(`${field} must be an ISO 8601 date-time with a timezone, e.g. 2027-01-04T10:00:00Z`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw badRequest(`${field} is not a valid date-time`);
  return date;
}

export function parseTitle(value) {
  if (typeof value !== "string" || value.trim() === "") throw badRequest("title is required");
  if (value.trim().length > 200) throw badRequest("title must be at most 200 characters");
  return value.trim();
}

// Validates a booking window. `requireFuture` is off for read-only searches.
export function checkWindow(startAt, endAt, { requireFuture = true } = {}) {
  if (endAt <= startAt) throw badRequest("endAt must be after startAt");
  if (requireFuture && startAt <= new Date()) throw badRequest("startAt must be in the future");
}
