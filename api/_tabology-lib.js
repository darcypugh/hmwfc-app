// Helpers for the Tabology webhook (files starting with an underscore are not exposed as API routes)
import crypto from "crypto";

// Tabology signs the raw request body with HMAC-SHA256 and sends it in the Signature header.
// The exact encoding is not documented, so accept hex or base64, with or without a "sha256=" prefix.
export function verifySignature(rawBody, header, secret) {
  if (!header || !secret) return false;
  const given = String(header).trim().replace(/^sha256=/i, "");
  const mac = crypto.createHmac("sha256", secret).update(rawBody).digest();
  const candidates = [mac.toString("hex"), mac.toString("base64"), mac.toString("base64url")];
  const g = Buffer.from(given);
  return candidates.some((c) => { const b = Buffer.from(c); return b.length === g.length && crypto.timingSafeEqual(b, g); });
}

const num = (v) => { const n = Number(v); return isFinite(n) ? n : null; };
const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);

// The day a cash up belongs to. A cash up run before 6am counts towards the previous trading day.
export function londonDay(value) {
  if (!value) return null;
  // "2026-12-20 23:11:19" has no timezone: Tabology already gives it in the venue's local time
  const naive = String(value).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):\d{2}(?::\d{2})?$/);
  if (naive) { if (+naive[2] >= 6) return naive[1]; const t = new Date(`${naive[1]}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
  const d = new Date(value); if (isNaN(d)) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  let day = `${p.year}-${p.month}-${p.day}`;
  if (+p.hour < 6) { const t = new Date(`${day}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); day = t.toISOString().slice(0, 10); }
  return day;
}

function actualOf(entry) { if (entry == null) return null; if (typeof entry === "number" || typeof entry === "string") return num(entry); if (typeof entry === "object") return num(entry.actual); return null; }
function expectedOf(entry) { if (entry && typeof entry === "object") return num(entry.expected); return null; }

// Pull what we need out of a cash-up event. Based on Tabology's example payload:
// { id, type: "cashup.ran", data: { id, from, to, ran_at, ran_by, gross_sales, payments: { cash|card: { expected, actual } },
//   closing_cash: { expected, actual, variance }, plan: { meta: { date, venue_name }, invoice: { lines }, warnings } } }
export function parseCashup(body) {
  const event = body.type || body.event || body.event_type || "";
  const d = (body.data && typeof body.data === "object" ? body.data : body.payload && typeof body.payload === "object" ? body.payload : body);
  const plan = d.plan && typeof d.plan === "object" ? d.plan : {};
  const meta = plan.meta && typeof plan.meta === "object" ? plan.meta : {};
  const pay = d.payments || d.payment_types || d.payment || null;
  let cash = null, card = null;
  if (pay && !Array.isArray(pay)) { cash = pay.cash; card = pay.card; }
  if (Array.isArray(pay)) { for (const p of pay) { const k = String(p.type || p.name || "").toLowerCase(); if (k.includes("cash")) cash = p; else if (k.includes("card")) card = p; } }
  const cashA = actualOf(cash), cardA = actualOf(card);
  const actual = cashA != null || cardA != null ? (cashA || 0) + (cardA || 0) : null;
  const cashE = expectedOf(cash), cardE = expectedOf(card);
  const expected = cashE != null || cardE != null ? (cashE || 0) + (cardE || 0) : null;
  const gross = num(d.gross_sales != null ? d.gross_sales : d.grossSales);
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
  const inv = plan.invoice && typeof plan.invoice === "object" ? plan.invoice : {};
  const metaDay = [meta.transaction_date, inv.transaction_date, meta.date].find(isDay) || null; // the trading date Tabology itself assigns
  const day = metaDay || londonDay(d.to) || londonDay(d.ran_at) || londonDay(d.from);
  const cc = d.closing_cash && typeof d.closing_cash === "object" ? d.closing_cash : null;
  const warnings = Array.isArray(plan.warnings) ? plan.warnings.map((w) => (typeof w === "string" ? w : w && (w.message || w.text) ? String(w.message || w.text) : JSON.stringify(w))) : [];
  const lines = Array.isArray(plan.invoice && plan.invoice.lines) ? plan.invoice.lines : [];
  return {
    event: String(event), id: String(d.id != null ? d.id : body.id != null ? body.id : `${d.to || d.ran_at || Date.now()}`), day,
    from: d.from || null, to: d.to || null, ranAt: d.ran_at || null, ranBy: d.ran_by || null, venue: meta.venue_name || null,
    gross: r2(gross), cash: r2(cashA), card: r2(cardA), actual: r2(actual), expected: r2(expected),
    cashVar: cashA != null && cashE != null ? r2(cashA - cashE) : null, cardVar: cardA != null && cardE != null ? r2(cardA - cardE) : null,
    variance: actual != null && expected != null ? r2(actual - expected) : null,
    closingCash: cc ? { expected: r2(num(cc.expected)), actual: r2(num(cc.actual)), variance: r2(num(cc.variance)) } : null,
    net: r2(num(meta.computed_subtotal)), vat: r2(num(meta.computed_total_tax)),
    warnings, lines, suggested: r2(actual != null ? actual : gross),
  };
}
