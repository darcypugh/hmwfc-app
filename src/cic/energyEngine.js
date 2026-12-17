// HMWFC CIC — electricity allocation engine.
// Pure functions, no React / Firebase. Everything is driven by:
//   meter     { "YYYY-MM-DD": [48 half-hour kWh values, null = missing] }
//   calendars { p1: [entry], p2: [entry], bld: [entry] }   (see expandSessions)
//   params    { loads, base, graceMin, rates, standingPencePerDay, vatPct, confirmed }
// "Calendar says who, meter says how much."

const pad = (n) => String(n).padStart(2, "0");
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const hm = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + (m || 0); };
const at = (dayStr, minutes) => { const d = parseDay(dayStr); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minutes).getTime(); };
export const slotStart = (dayStr, i) => at(dayStr, i * 30);
const HALF = 30 * 60000;

export function listDays(from, to) {
  const out = [];
  const d = parseDay(from); const end = parseDay(to);
  while (d <= end) { out.push(dayKey(d)); d.setDate(d.getDate() + 1); }
  return out;
}

// ── CSV import ───────────────────────────────────────────────────────────────
export function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

export function parseStamp(s) {
  if (s == null) return null;
  s = String(s).trim();
  if (!s) return null;
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0));
  // "Mon 09 Nov 2026 00:00", "9 November 2026 14:30" (weekday optional)
  m = s.match(/^(?:[A-Za-z]{3,9},?\s+)?(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (m) {
    const mi = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[2].slice(0, 3).toLowerCase());
    if (mi >= 0) return new Date(+m[3], mi, +m[1], +(m[4] || 0), +(m[5] || 0));
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) { const d = new Date(s); return isNaN(d) ? null : d; }
  return null;
}

// Suggest a column mapping from the first rows. The user can override it in the UI.
export function guessMapping(rows) {
  if (!rows.length) return null;
  const first = rows[0];
  const header = first.some((c) => c.trim() !== "" && isNaN(parseFloat(c)) && !parseStamp(c));
  if (first.length >= 48 + 1 && rows.length > 1) {
    const dateCol = first.findIndex((_, i) => parseStamp((rows[1] || [])[i]));
    return { mode: "wide", header, dateCol: Math.max(dateCol, 0), firstSlotCol: Math.max(dateCol, 0) + 1, unit: "kwh" };
  }
  const names = header ? first.map((c) => c.toLowerCase()) : [];
  let tsCol = names.findIndex((n) => /start|interval|time|date|period/.test(n));
  let kwhCol = names.findIndex((n) => /kwh|consum|usage|value|reading/.test(n));
  if (tsCol < 0) tsCol = 0;
  if (kwhCol < 0 || kwhCol === tsCol) kwhCol = first.findIndex((_, i) => i !== tsCol);
  const unit = header && /\bwh\b/.test(names[kwhCol] || "") && !/kwh/.test(names[kwhCol] || "") ? "wh" : "kwh";
  return { mode: "long", header, tsCol, kwhCol, unit };
}

export function importReadings(rows, map) {
  const out = {}; let bad = 0, count = 0;
  const mult = map.unit === "wh" ? 0.001 : 1;
  const ensure = (k) => (out[k] || (out[k] = Array(48).fill(null)));
  for (let r = map.header ? 1 : 0; r < rows.length; r++) {
    const row = rows[r];
    if (map.mode === "long") {
      const d = parseStamp(row[map.tsCol]); const v = parseFloat(row[map.kwhCol]);
      if (!d || !isFinite(v)) { bad++; continue; }
      const a = ensure(dayKey(d)); const i = d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0);
      a[i] = (a[i] || 0) + v * mult; count++;
    } else {
      const d = parseStamp(row[map.dateCol]);
      if (!d) { bad++; continue; }
      const a = ensure(dayKey(d));
      for (let i = 0; i < 48; i++) { const v = parseFloat(row[map.firstSlotCol + i]); if (isFinite(v)) { a[i] = v * mult; count++; } }
    }
  }
  for (const k of Object.keys(out)) out[k] = out[k].map((v) => (v == null ? null : Math.round(v * 10000) / 10000));
  return { meter: out, count, bad, days: Object.keys(out).sort() };
}

// ── Calendars ────────────────────────────────────────────────────────────────
// entry: { id, who: "jf"|"hmw"|"cic", start:"HH:MM", end:"HH:MM", note,
//          days:[0-6] (0=Sun) + optional from/to  → recurring
//          date:"YYYY-MM-DD"                       → one-off
//          cancel:true + date (+ optional start/end) → removes matching sessions that day }
export function expandSessions(entries, fromDay, toDay) {
  const list = (entries || []).filter(Boolean);
  const cancels = list.filter((e) => e.cancel);
  const out = [];
  for (const k of listDays(fromDay, toDay)) {
    const dow = parseDay(k).getDay();
    for (const e of list) {
      if (e.cancel || !e.start || !e.end) continue;
      const match = e.date ? e.date === k : (e.days || []).includes(dow) && (!e.from || k >= e.from) && (!e.to || k <= e.to);
      if (!match) continue;
      const s = hm(e.start), en = hm(e.end);
      const cancelled = cancels.some((c) => c.date === k && (!c.start || !c.end || (hm(c.start) < en && hm(c.end) > s)));
      if (cancelled) continue;
      out.push({ id: e.id, who: e.who, day: k, startMs: at(k, s), endMs: at(k, en), note: e.note || "" });
    }
  }
  return out;
}

const byDay = (sessions) => { const m = {}; for (const s of sessions) (m[s.day] || (m[s.day] = [])).push(s); return m; };

// ── Baseload and floodlight loads ────────────────────────────────────────────
// Always-on load per half hour = mean of the quietest quarter of overnight (00:30–05:30) readings.
export function estimateBaseload(meter, days) {
  const vals = [];
  for (const k of days) { const a = meter[k]; if (!a) continue; for (let i = 1; i <= 10; i++) if (typeof a[i] === "number") vals.push(a[i]); }
  if (vals.length < 10) return null;
  vals.sort((x, y) => x - y);
  const n = Math.max(1, Math.floor(vals.length / 4));
  return vals.slice(0, n).reduce((s, v) => s + v, 0) / n;
}

export function baseloadByMonth(meter) {
  const months = {};
  for (const k of Object.keys(meter)) (months[k.slice(0, 7)] || (months[k.slice(0, 7)] = [])).push(k);
  const out = {};
  for (const [m, days] of Object.entries(months)) { const b = estimateBaseload(meter, days); if (b != null) out[m] = b; }
  return out;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

// Measures each pitch's floodlight load (kWh per half hour) from "clean" sessions: only that pitch is
// booked and the building is not booked by Just Football. Slots fully inside the session, excess over baseload.
export function measureLoads(meter, cal, baseMap, fromDay, toDay) {
  const S = { p1: expandSessions(cal.p1, fromDay, toDay), p2: expandSessions(cal.p2, fromDay, toDay), bld: expandSessions(cal.bld, fromDay, toDay) };
  const res = {};
  for (const pitch of ["p1", "p2"]) {
    const other = pitch === "p1" ? "p2" : "p1";
    const ex = []; let sessions = 0;
    for (const s of S[pitch]) {
      const clash = S[other].some((o) => o.day === s.day && o.startMs < s.endMs && o.endMs > s.startMs)
        || S.bld.some((o) => o.who === "jf" && o.day === s.day && o.startMs < s.endMs && o.endMs > s.startMs);
      if (clash || !meter[s.day]) continue;
      const base = baseMap[s.day.slice(0, 7)] ?? 0;
      let used = false;
      for (let i = 0; i < 48; i++) {
        const st = slotStart(s.day, i);
        if (st >= s.startMs && st + HALF <= s.endMs && typeof meter[s.day][i] === "number") { ex.push(Math.max(0, meter[s.day][i] - base)); used = true; }
      }
      if (used) sessions++;
    }
    res[pitch] = ex.length >= 3 ? { load: median(ex), slots: ex.length, sessions } : null;
  }
  return res;
}

// ── Allocation ───────────────────────────────────────────────────────────────
function rateAt(ms, bands) {
  const d = new Date(ms); const mins = d.getHours() * 60 + d.getMinutes();
  for (const b of bands) { const s = hm(b.start), e = hm(b.end); if (s <= e ? mins >= s && mins < e : mins >= s || mins < e) return +b.pence; }
  return +(bands[0] && bands[0].pence) || 0;
}
const uniq = (a) => [...new Set(a)];

export const flagKey = (f) => `${f.type}|${f.day}|${f.startMs}`;

// Public entry: allocates, then (if the reviewer assigned any flagged events to a party) allocates again with those
// events' extra usage given to the chosen party. params.assignments = { [flagKey]: "jf" | "hmw" | "cic" }.
export function allocate(meter, cal, params) {
  const first = run(meter, cal, params, []);
  const a = params.assignments || {};
  const notes = params.notes || {};
  const windows = first.flags.filter((f) => a[flagKey(f)]).map((f) => ({ startMs: f.startMs, endMs: f.endMs, who: a[flagKey(f)], key: flagKey(f), note: notes[flagKey(f)] || "" }));
  if (!windows.length) return first;
  return run(meter, cal, params, windows);
}

function run(meter, cal, params, windows) {
  const { from, to } = params;
  const grace = (params.graceMin ?? 15) * 60000;
  const assignments = params.assignments || {};
  const rates = params.rates && params.rates.length ? params.rates : [{ start: "00:00", end: "24:00", pence: 0 }];
  const days = listDays(from, to);
  const S = {
    p1: byDay(expandSessions(cal.p1, from, to)),
    p2: byDay(expandSessions(cal.p2, from, to)),
    bld: byDay(expandSessions(cal.bld, from, to)),
  };
  const monthBase = params.base || {};
  const baseFor = (k) => (typeof monthBase === "number" ? monthBase : monthBase[k.slice(0, 7)] ?? 0);
  const loads = { p1: params.loads?.p1 ?? 0, p2: params.loads?.p2 ?? 0 };
  const flags = []; const slots = []; let missing = 0;
  const tag = (f) => { f.key = flagKey(f); f.assigned = assignments[f.key] || null; f.note2 = (params.notes || {})[f.key] || ""; return f; };

  // Pre-pass: Just Football pitch sessions where the meter shows no rise are held (charged to CIC) until the reviewer assigns them.
  const held = new Set();
  for (const pitch of ["p1", "p2"]) {
    for (const k of days) for (const s of S[pitch][k] || []) {
      if (s.who !== "jf" || !meter[k] || !loads[pitch]) continue;
      const base = baseFor(k); const ex = [];
      for (let i = 0; i < 48; i++) { const st = slotStart(k, i); if (st >= s.startMs && st + HALF <= s.endMs && typeof meter[k][i] === "number") ex.push(Math.max(0, meter[k][i] - base)); }
      if (!ex.length) continue;
      const avg = ex.reduce((a, b) => a + b, 0) / ex.length;
      if (avg < 0.4 * loads[pitch]) {
        const f = tag({ type: "nomatch", sessionKey: `${pitch}|${s.day}|${s.id}`, pitch, day: s.day, startMs: s.startMs, endMs: s.endMs, kwh: avg * ex.length, note: "Booked for Just Football but the meter shows no matching rise. Held (not charged) unless you assign it." });
        flags.push(f);
        if (!f.assigned) held.add(f.sessionKey);
      }
    }
  }

  const unbookedThreshold = params.unbookedThreshold ?? 0.75 * Math.min(...[loads.p1, loads.p2].filter((x) => x > 0), Infinity);
  let openUnbooked = null; const openOverlap = {};

  for (const k of days) {
    const arr = meter[k];
    for (let i = 0; i < 48; i++) {
      const kwh = arr ? arr[i] : null;
      if (typeof kwh !== "number") { missing++; continue; }
      const s = slotStart(k, i), e = s + HALF;
      // Bookings that touch this half hour. A booking that really covers the slot wins; the grace window only
      // applies when nothing is actually booked in the slot (so back-to-back bookings hand over cleanly).
      const act = (cal2) => {
        const all = S[cal2][k] || [];
        const exact = all.filter((x) => s < x.endMs && e > x.startMs);
        return exact.length ? exact : all.filter((x) => s < x.endMs + grace && e > x.startMs - grace);
      };
      const base = Math.min(kwh, baseFor(k));
      const rec = { ms: s, day: k, i, kwh, jf: 0, hmw: 0, cic: base, parts: [{ who: "cic", cal: "base", kwh: base }] };
      let rem = kwh - base;
      const add = (who, cal2, v, extra) => { if (v <= 0) return; rec[who] += v; rec.parts.push({ who, cal: cal2, kwh: v, ...(extra || {}) }); };
      const booked = { p1: act("p1"), p2: act("p2"), bld: act("bld") };
      const win = windows.find((w) => s >= w.startMs && s < w.endMs);
      if (win) {
        add(win.who, "assigned", rem, { winKey: win.key, note: win.note }); // the reviewer decided who pays for this event
        // still check for flags below so the review list stays complete
      } else {
        for (const pitch of ["p1", "p2"]) {
          const a = booked[pitch]; if (!a.length || !loads[pitch]) continue;
          const take = Math.min(rem, loads[pitch]); rem -= take;
          const whos = uniq(a.map((x) => x.who));
          for (const w of whos) {
            const isHeld = a.some((x) => x.who === "jf" && held.has(`${pitch}|${x.day}|${x.id}`));
            add(w === "jf" && isHeld ? "cic" : w, pitch, take / whos.length);
          }
        }
        if (rem > 1e-9) {
          const b = booked.bld;
          if (b.length) { const whos = uniq(b.map((x) => x.who)); for (const w of whos) add(w, "bld", rem / whos.length); }
          else add("cic", "bld", rem);
        }
      }
      // Overlapping bookings on one pitch (merged into one event while consecutive)
      for (const pitch of ["p1", "p2"]) {
        const a = booked[pitch]; const whos = uniq(a.map((x) => x.who));
        const o = openOverlap[pitch];
        if (whos.length > 1) {
          if (o && o.endMs === s) { o.endMs = e; o.kwh += Math.max(0, kwh - base); }
          else { const f = tag({ type: "overlap", pitch, day: k, startMs: s, endMs: e, kwh: Math.max(0, kwh - base), note: `Two parties booked on ${pitch === "p1" ? "Pitch One" : "Pitch Two"} at the same time. Split equally unless you assign it.` }); flags.push(f); openOverlap[pitch] = f; }
        }
      }
      // Unbooked rise: floodlight-sized excess with nothing booked anywhere.
      const anyBooked = booked.p1.length || booked.p2.length || booked.bld.length;
      if (!anyBooked && isFinite(unbookedThreshold) && kwh - base >= unbookedThreshold) {
        if (openUnbooked && openUnbooked.day === k && openUnbooked.endMs === s) { openUnbooked.endMs = e; openUnbooked.kwh += kwh - base; }
        else { openUnbooked = tag({ type: "unbooked", day: k, startMs: s, endMs: e, kwh: kwh - base, note: "Meter rise with no booking. Charged to the CIC unless you assign it." }); flags.push(openUnbooked); }
      }
      rec.cost = { jf: 0, hmw: 0, cic: 0 };
      const r = rateAt(s, rates) + (+params.levyPence || 0); // unit rate plus Climate Change Levy, pence per kWh
      for (const p of rec.parts) p.pence = p.kwh * r;
      for (const w of ["jf", "hmw", "cic"]) rec.cost[w] = (rec[w] * r) / 100;
      slots.push(rec);
    }
  }
  // Keys depend on the merged start, which is fixed once an event opens, so tag again for any merged event.
  for (const f of flags) { f.key = flagKey(f); f.assigned = assignments[f.key] || null; f.note2 = (params.notes || {})[f.key] || ""; }

  const kwh = { jf: 0, hmw: 0, cic: 0, total: 0 }; const cost = { jf: 0, hmw: 0, cic: 0, total: 0 };
  for (const r of slots) { for (const w of ["jf", "hmw", "cic"]) { kwh[w] += r[w]; cost[w] += r.cost[w]; } kwh.total += r.kwh; }
  cost.total = cost.jf + cost.hmw + cost.cic;
  // Standing charge per day, with optional dated changes (e.g. a new rate starting part way through the period).
  const changes = [...(params.standingChanges || [])].filter((c) => c.from).sort((x, y) => x.from.localeCompare(y.from));
  const standingFor = (k) => { let p = params.standingPencePerDay || 0; for (const c of changes) if (k >= c.from) p = +c.pence || 0; return p; };
  const standingTotal = days.reduce((sum, k) => sum + standingFor(k), 0) / 100;
  const standing = {};
  for (const w of ["jf", "hmw", "cic"]) standing[w] = kwh.total ? (standingTotal * kwh[w]) / kwh.total : 0;
  standing.total = standingTotal;
  return { params: { from, to, days: days.length }, slots, flags, missing, kwh, cost, standing, loads, held: [...held] };
}

// ── Invoice ──────────────────────────────────────────────────────────────────
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const CAL_LABEL = { p1: "Pitch One floodlights", p2: "Pitch Two floodlights", bld: "Building", assigned: "Assigned after review" };
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const dayLabel = (k) => { const d = parseDay(k); return `${DOW[d.getDay()]} ${pad(d.getDate())} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getFullYear()}`; };

export function buildInvoice(result, params, who = "jf") {
  const groups = {};
  for (const s of result.slots) for (const p of s.parts) {
    if (p.who !== who || p.cal === "base") continue;
    const key = p.cal === "assigned" ? `${s.day}|assigned|${p.winKey}` : `${s.day}|${p.cal}`;
    const label = p.cal === "assigned" ? (p.note ? `Additional usage: ${p.note}` : "Additional usage (reviewed)") : CAL_LABEL[p.cal];
    const g = groups[key] || (groups[key] = { day: s.day, cal: p.cal, label, first: s.ms, last: s.ms, kwh: 0, pence: 0, meter: 0, base: 0, seen: new Set() });
    g.kwh += p.kwh; g.pence += p.pence || 0; g.first = Math.min(g.first, s.ms); g.last = Math.max(g.last, s.ms + HALF);
    if (!g.seen.has(s.ms)) { g.seen.add(s.ms); g.meter += s.kwh; g.base += (s.parts.find((x) => x.cal === "base") || { kwh: 0 }).kwh; }
  }
  const lines = Object.values(groups).sort((a, b) => a.day.localeCompare(b.day) || a.first - b.first).map((g) => ({
    day: g.day, label: g.label, cal: g.cal, from: g.first, to: g.last,
    kwh: Math.round(g.kwh * 100) / 100, rate: g.kwh ? Math.round((g.pence / g.kwh) * 100) / 100 : 0, net: r2(g.pence / 100),
    meterKwh: Math.round(g.meter * 100) / 100, alwaysOnKwh: Math.round(g.base * 100) / 100,
  }));
  const usageNet = r2(lines.reduce((s, l) => s + l.net, 0));
  const pct = result.kwh.total ? result.kwh[who] / result.kwh.total : 0;
  const standing = { total: r2(result.standing.total), pct, net: r2(result.standing[who]) };
  const net = r2(usageNet + standing.net);
  const vat = r2((net * (params.vatPct || 0)) / 100);
  return { who, levyPence: +params.levyPence || 0, period: { from: result.params.from, to: result.params.to }, lines, usageNet, standing, net, vatPct: params.vatPct || 0, vat, gross: r2(net + vat), kwh: Math.round(result.kwh[who] * 100) / 100, siteKwh: Math.round(result.kwh.total * 100) / 100 };
}

// Everything needed to explain an invoice in plain English, saved with the invoice so it never changes.
export function buildWorkings(result, params, inv, extra = {}) {
  const who = inv.who || "jf";
  let alwaysOn = 0;
  for (const s of result.slots) for (const p of s.parts) if (p.cal === "base") alwaysOn += p.kwh;
  const total = result.kwh.total;
  const cicOther = Math.max(0, result.kwh.cic - alwaysOn);
  // Standing charge: consecutive days at the same daily rate become one row
  const changes = [...(params.standingChanges || [])].filter((c) => c.from).sort((x, y) => x.from.localeCompare(y.from));
  const rateOn = (k) => { let p = params.standingPencePerDay || 0; for (const c of changes) if (k >= c.from) p = +c.pence || 0; return p; };
  const segs = [];
  for (const k of listDays(result.params.from, result.params.to)) {
    const r = rateOn(k); const last = segs[segs.length - 1];
    if (last && last.pence === r) { last.to = k; last.days++; } else segs.push({ from: k, to: k, days: 1, pence: r });
  }
  for (const sg of segs) sg.amount = r2((sg.days * sg.pence) / 100);
  const base = params.base;
  const periodMonths = new Set(listDays(result.params.from, result.params.to).map((k) => k.slice(0, 7)));
  const baseline = typeof base === "number" ? { all: base } : Object.fromEntries(Object.entries(base || {}).filter(([m]) => periodMonths.has(m)));
  const halfHours = [];
  for (const s of result.slots) {
    if (!(s[who] > 0)) continue;
    const cals = s.parts.filter((p) => p.who === who && p.cal !== "base").map((p) => p.cal).join("+");
    const pence = s.parts.filter((p) => p.who === who).reduce((a, p) => a + (p.pence || 0), 0);
    halfHours.push([s.ms, Math.round(s.kwh * 1000) / 1000, Math.round(s.parts.find((p) => p.cal === "base").kwh * 1000) / 1000, Math.round(s[who] * 1000) / 1000, cals, Math.round(pence * 100) / 100]);
  }
  return {
    period: inv.period, days: result.params.days, graceMin: params.graceMin ?? 15, missing: result.missing,
    kwh: { site: Math.round(total * 10) / 10, alwaysOn: Math.round(alwaysOn * 10) / 10, cicOther: Math.round(cicOther * 10) / 10, hmw: Math.round(result.kwh.hmw * 10) / 10, jf: Math.round(result.kwh[who] * 10) / 10 },
    baseline, loads: result.loads, measured: extra.measured || null, rates: (params.rates || []).map((r) => ({ start: r.start, end: r.end, pence: +r.pence })), levyPence: +params.levyPence || 0, vatPct: +params.vatPct || 0,
    standing: { segments: segs, total: r2(result.standing.total), jfKwh: Math.round(result.kwh[who] * 10) / 10, siteKwh: Math.round(total * 10) / 10, pct: total ? result.kwh[who] / total : 0, net: r2(result.standing[who]) },
    flags: result.flags.map((f) => ({ type: f.type, pitch: f.pitch || "", day: f.day, startMs: f.startMs, endMs: f.endMs, kwh: Math.round((f.kwh || 0) * 10) / 10, assigned: f.assigned || "", note: f.note2 || "" })),
    halfHours,
  };
}

export function halfHourCsv(w) {
  const t = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const rows = [["Date", "Half hour starts", "Whole-site meter kWh", "Always-on kWh taken off", "Charged to Just Football kWh", "Charged for", "Amount before VAT and standing charge (GBP)"]];
  for (const h of w.halfHours) rows.push([dayLabel(dayKey(new Date(h[0]))), t(h[0]), h[1], h[2], h[3], h[4], (h[5] / 100).toFixed(2)]);
  return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
}

export function invoiceCsv(inv) {
  const rows = [["Date", "What", "From", "To", "kWh", "Rate (p/kWh)", "Amount (GBP)"]];
  const t = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  for (const l of inv.lines) rows.push([dayLabel(l.day), l.label, t(l.from), t(l.to), l.kwh, l.rate, l.net.toFixed(2)]);
  rows.push(["", `Standing charge share (${(inv.standing.pct * 100).toFixed(1)}% of ${inv.standing.total.toFixed(2)})`, "", "", "", "", inv.standing.net.toFixed(2)]);
  rows.push(["", "Net", "", "", "", "", inv.net.toFixed(2)]);
  rows.push(["", `VAT ${inv.vatPct}%`, "", "", "", "", inv.vat.toFixed(2)]);
  rows.push(["", "Total", "", "", "", "", inv.gross.toFixed(2)]);
  return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
}
