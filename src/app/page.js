"use client";

// A deliberately small demo UI over the REST API. All rules (clashes,
// ownership, validation) live in the backend; this page only calls it and
// shows the result or the API's error message.

import { useCallback, useEffect, useState } from "react";

// --- helpers ---------------------------------------------------------------

const pad = (n) => String(n).padStart(2, "0");
function todayPlus(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
// "2027-01-04" + "10:00" in the browser's time zone -> ISO string in UTC.
const toIso = (date, time) => new Date(`${date}T${time}`).toISOString();
const fmt = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
// ISO -> values for <input type="date"> / <input type="time"> in local time.
const dateOf = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const timeOf = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

async function api(path, { userId, method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(userId ? { "x-user-id": String(userId) } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    const conflicts = data.error?.details?.conflicts;
    const extra = conflicts?.length ? ` (clashes: ${conflicts.map((c) => fmt(c.startAt)).join(", ")})` : "";
    throw new Error(`${res.status}: ${data.error?.message ?? "Request failed"}${extra}`);
  }
  return data;
}

// --- page ------------------------------------------------------------------

export default function Home() {
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState(1);
  const [rooms, setRooms] = useState([]);
  const [message, setMessage] = useState(null); // { kind: "ok" | "error", text }

  // Search form
  const [date, setDate] = useState(todayPlus(1));
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("11:00");
  const [capacity, setCapacity] = useState("");
  const [freeRooms, setFreeRooms] = useState(null);
  const [title, setTitle] = useState("Team sync");
  const [weeks, setWeeks] = useState(1);

  const [mine, setMine] = useState([]);
  const [scheduleRoom, setScheduleRoom] = useState(1);
  const [schedule, setSchedule] = useState([]);
  const [editing, setEditing] = useState(null); // { id, date, start, end }

  const report = (kind, text) => setMessage({ kind, text });

  const fetchMine = useCallback(() => api("/api/bookings/me", { userId }), [userId]);
  const fetchSchedule = useCallback(() => api(`/api/rooms/${scheduleRoom}/bookings`), [scheduleRoom]);

  // Re-load both lists after a booking is created, changed or cancelled.
  const refresh = useCallback(async () => {
    const [m, s] = await Promise.all([fetchMine(), fetchSchedule()]);
    setMine(m);
    setSchedule(s);
  }, [fetchMine, fetchSchedule]);

  useEffect(() => {
    api("/api/users").then(setUsers).catch((e) => report("error", e.message));
    api("/api/rooms").then(setRooms).catch((e) => report("error", e.message));
  }, []);

  // `stale` drops a slow response that arrives after the user switched
  // person/room, so it can't overwrite the newer list.
  useEffect(() => {
    let stale = false;
    fetchMine().then((m) => { if (!stale) setMine(m); }).catch((e) => report("error", e.message));
    return () => { stale = true; };
  }, [fetchMine]);

  useEffect(() => {
    let stale = false;
    fetchSchedule().then((s) => { if (!stale) setSchedule(s); }).catch((e) => report("error", e.message));
    return () => { stale = true; };
  }, [fetchSchedule]);

  async function search(e) {
    e?.preventDefault();
    try {
      const qs = new URLSearchParams({ start: toIso(date, start), end: toIso(date, end) });
      if (capacity) qs.set("capacity", capacity);
      setFreeRooms(await api(`/api/rooms?${qs}`));
      setMessage(null);
    } catch (err) {
      setFreeRooms(null);
      report("error", err.message);
    }
  }

  async function book(roomId) {
    const body = { roomId, title, startAt: toIso(date, start), endAt: toIso(date, end) };
    try {
      if (Number(weeks) > 1) {
        const s = await api("/api/booking-series", { userId, method: "POST", body: { ...body, weeks: Number(weeks) } });
        report("ok", `Booked ${s.bookings.length} weekly meetings (series #${s.id}).`);
      } else {
        const b = await api("/api/bookings", { userId, method: "POST", body });
        report("ok", `Booked #${b.id}.`);
      }
      setScheduleRoom(roomId);
      await Promise.all([search(), refresh()]);
    } catch (err) {
      report("error", err.message);
    }
  }

  async function cancel(b) {
    try {
      await api(`/api/bookings/${b.id}`, { userId, method: "DELETE" });
      report("ok", `Cancelled #${b.id}.`);
      await refresh();
    } catch (err) { report("error", err.message); }
  }

  async function cancelSeries(seriesId) {
    try {
      const r = await api(`/api/booking-series/${seriesId}`, { userId, method: "DELETE" });
      report("ok", `Cancelled ${r.cancelled} upcoming meetings in series #${seriesId}.`);
      await refresh();
    } catch (err) { report("error", err.message); }
  }

  async function saveEdit() {
    try {
      await api(`/api/bookings/${editing.id}`, {
        userId, method: "PATCH",
        body: { startAt: toIso(editing.date, editing.start), endAt: toIso(editing.date, editing.end) },
      });
      report("ok", `Rescheduled #${editing.id}.`);
      setEditing(null);
      await refresh();
    } catch (err) { report("error", err.message); }
  }

  return (
    <main className="wrap">
      <header className="top">
        <h1>Meeting rooms</h1>
        <label>
          Acting as{" "}
          <select value={userId} onChange={(e) => { setUserId(Number(e.target.value)); setEditing(null); }}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      </header>

      {message && <p className={`msg ${message.kind}`}>{message.text}</p>}

      <section className="card">
        <h2>Find a free room</h2>
        <form className="row" onSubmit={search}>
          <label>Date <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label>From <input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label>To <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
          <label>Min seats <input type="number" min="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="any" /></label>
          <button type="submit">Search</button>
        </form>

        {freeRooms && (
          <>
            <div className="row">
              <label>Title <input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
              <label>Repeat weekly for <input type="number" min="1" max="52" value={weeks} onChange={(e) => setWeeks(e.target.value)} /> week(s)</label>
            </div>
            {freeRooms.length === 0 ? (
              <p className="muted">No rooms free for that time.</p>
            ) : (
              <ul className="list">
                {freeRooms.map((r) => (
                  <li key={r.id}>
                    <span><strong>{r.name}</strong> · {r.capacity} seats · floor {r.floor}</span>
                    <button onClick={() => book(r.id)}>{Number(weeks) > 1 ? `Book ${weeks} weeks` : "Book"}</button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section className="card">
        <h2>My upcoming bookings</h2>
        {mine.length === 0 && <p className="muted">Nothing booked.</p>}
        <ul className="list">
          {mine.map((b) => (
            <li key={b.id}>
              {editing?.id === b.id ? (
                <span className="row">
                  <input type="date" value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} />
                  <input type="time" value={editing.start} onChange={(e) => setEditing({ ...editing, start: e.target.value })} />
                  <input type="time" value={editing.end} onChange={(e) => setEditing({ ...editing, end: e.target.value })} />
                  <button onClick={saveEdit}>Save</button>
                  <button className="ghost" onClick={() => setEditing(null)}>Cancel edit</button>
                </span>
              ) : (
                <>
                  <span>
                    <strong>{b.title}</strong> · {b.room.name} · {fmt(b.startAt)}–{fmtTime(b.endAt)}
                    {b.seriesId && <span className="tag">weekly</span>}
                  </span>
                  <span className="actions">
                    <button className="ghost" onClick={() => setEditing({ id: b.id, date: dateOf(b.startAt), start: timeOf(b.startAt), end: timeOf(b.endAt) })}>Reschedule</button>
                    <button className="danger" onClick={() => cancel(b)}>Cancel</button>
                    {b.seriesId && <button className="danger" onClick={() => cancelSeries(b.seriesId)}>Cancel series</button>}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>
          Room schedule (next 7 days){" "}
          <select value={scheduleRoom} onChange={(e) => setScheduleRoom(Number(e.target.value))}>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </h2>
        {schedule.length === 0 && <p className="muted">No bookings.</p>}
        <ul className="list">
          {schedule.map((b) => (
            <li key={b.id}>
              <span>{fmt(b.startAt)}–{fmtTime(b.endAt)} · <strong>{b.title}</strong> · {b.user.name}</span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
