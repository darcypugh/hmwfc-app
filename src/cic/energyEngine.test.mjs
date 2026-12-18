import * as E from "./energyEngine.js";
import assert from "node:assert";

// Synthetic month: Nov 2026. base 0.15 kWh/hh, P1 4.0, P2 4.5, building (JF) +1.5, hmw building +0.8, bar +1.0 (unbooked CIC use is below threshold)
const BASE = 0.15, L1 = 4.0, L2 = 4.5;
const cal = {
  p1: [
    { id: "jf1", who: "jf", days: [1, 3], start: "18:00", end: "20:00" },       // Mon/Wed JF
    { id: "hm1", who: "hmw", days: [4], start: "19:30", end: "21:00" },          // Thu Hemsworth on P1
  ],
  p2: [{ id: "hm2", who: "hmw", days: [2], start: "19:30", end: "21:00" }],       // Tue Hemsworth on P2
  bld: [{ id: "jfb", who: "jf", days: [1, 2, 3, 4, 5], start: "09:00", end: "15:00" }],
};
const from = "2026-11-01", to = "2026-11-30";
const days = E.listDays(from, to);
const meter = {};
for (const k of days) {
  const a = Array(48).fill(BASE);
  const dow = E.parseDay(k).getDay();
  const put = (h1, h2, v) => { for (let i = h1 * 2; i < h2 * 2; i++) a[i] += v; };
  if ([1, 2, 3, 4, 5].includes(dow)) put(9, 15, 1.5);                 // JF in the building
  if (dow === 1 || dow === 3) put(18, 20, L1);                          // JF floodlights
  if (dow === 4) { for (let i = 39; i < 42; i++) a[i] += L1; }          // Hemsworth Thu 19:30-21:00 on P1
  if (dow === 2) { for (let i = 39; i < 42; i++) a[i] += L2; }          // Hemsworth Tue on P2
  if (dow === 0) put(10, 12, 1.0);                                       // CIC bar use
  meter[k] = a;
}
// Unbooked rise: Fri 13th 19:00-20:00 on P1
for (const i of [38, 39]) meter["2026-11-13"][i] += L1;
// Booked but no rise: cancel the rise for Wed 25th JF session
for (let i = 36; i < 40; i++) meter["2026-11-25"][i] = BASE;

const baseMap = E.baseloadByMonth(meter);
assert(Math.abs(baseMap["2026-11"] - BASE) < 1e-6, "baseload");
const m = E.measureLoads(meter, cal, baseMap, from, to);
console.log("measured", m);
assert(Math.abs(m.p1.load - L1) < 0.01, "p1 load");
assert(Math.abs(m.p2.load - L2) < 0.01, "p2 load");

const params = { from, to, base: baseMap, loads: { p1: m.p1.load, p2: m.p2.load }, graceMin: 15, rates: [{ start: "00:00", end: "24:00", pence: 30 }], standingPencePerDay: 60, vatPct: 20 };
const res = E.allocate(meter, cal, params);
const sum = res.kwh.jf + res.kwh.hmw + res.kwh.cic;
assert(Math.abs(sum - res.kwh.total) < 1e-6, "kWh conserved");
const total = days.reduce((s, k) => s + meter[k].reduce((a, b) => a + b, 0), 0);
assert(Math.abs(total - res.kwh.total) < 1e-6, "total matches meter");
console.log("kwh", Object.fromEntries(Object.entries(res.kwh).map(([k, v]) => [k, +v.toFixed(2)])));
console.log("flags", res.flags.map((f) => f.type + " " + f.day));
assert(res.flags.some((f) => f.type === "unbooked" && f.day === "2026-11-13"), "unbooked flagged");
assert(res.flags.some((f) => f.type === "nomatch" && f.day === "2026-11-25"), "nomatch flagged");
// JF: Mondays + Wednesdays (4 + 4 minus held 25th) floodlights; building weekdays
const inv = E.buildInvoice(res, params);
console.log("invoice net", inv.net, "gross", inv.gross, "lines", inv.lines.length, "standing", inv.standing);
// Expected JF floodlight kWh: Mondays 2,9,16,23,30 (5) + Wednesdays 4,11,18 (3; 25th held) = 8 sessions x 4 slots x 4.0 = 128
const fl = inv.lines.filter((l) => l.cal === "p1").reduce((s, l) => s + l.kwh, 0);
assert(Math.abs(fl - 128) < 0.5, "JF floodlight kWh " + fl);
// Hemsworth Thursday on P1 must not be billed to JF
assert(res.slots.filter((s) => s.day === "2026-11-05" && s.i === 40).every((s) => s.jf === 0), "Thu P1 not JF");
// CSV export works
assert(E.invoiceCsv(inv).includes("Total"));
// CSV import: long and wide
const long = E.parseCsv('"Consumption (kWh)","Start","End"\n0.5,"2026-11-01T00:00:00+00:00","2026-11-01T00:30:00+00:00"\n0.7,"2026-11-01T00:30:00+00:00","x"\n');
const g = E.guessMapping(long); const imp = E.importReadings(long, g);
assert(g.mode === "long" && imp.count === 2, "long import");
const wide = E.parseCsv("MPAN,Date," + Array.from({ length: 48 }, (_, i) => "HH" + (i + 1)).join(",") + "\n123,01/11/2026," + Array.from({ length: 48 }, () => "0.2").join(",") + "\n");
const gw = E.guessMapping(wide); const iw = E.importReadings(wide, gw);
assert(gw.mode === "wide" && iw.count === 48, "wide import " + JSON.stringify(gw));
console.log("ALL OK");

// Levy: unit rate 30p + 1p levy must raise JF usage cost by exactly levy x JF kWh
const resL = E.allocate(meter, cal, { ...params, levyPence: 1 });
const invL = E.buildInvoice(resL, { ...params, levyPence: 1 });
const expectExtra = (resL.kwh.jf * 1) / 100;
assert(Math.abs((resL.cost.jf - res.cost.jf) - expectExtra) < 1e-6, "levy cost");
assert(invL.levyPence === 1);
console.log("LEVY OK");

// Standing charge change part way: 21 days @ 1022.9p then 10 days @ 1609.8p (matches the real 11/03-10/04 invoice: 214.81 + 160.98)
const resS = E.allocate(meter, cal, { ...params, from: "2026-11-01", to: "2026-11-30", standingPencePerDay: 100, standingChanges: [{ from: "2026-11-21", pence: 200 }] });
assert(Math.abs(resS.standing.total - (20 * 1 + 10 * 2)) < 1e-9, "standing change " + resS.standing.total);
console.log("STANDING OK");

// Real supplier export format: "Mon 09 Nov 2026 00:00", 8 columns, kWh in column 6
import fs from "node:fs";
const real = "/mnt/user-data/uploads/a4dd74c6-usage-export_1.csv";
if (fs.existsSync(real)) {
  const rr = E.parseCsv(fs.readFileSync(real, "utf8").replace(/^\uFEFF/, ""));
  const gm = E.guessMapping(rr); const im = E.importReadings(rr, gm);
  console.log("real csv mapping", JSON.stringify(gm), "days", im.days.length, "readings", im.count, "bad", im.bad);
  assert(im.count === 1584 && im.days.length === 33 && im.bad === 0, "real csv import");
  const tot = im.days.reduce((a, k) => a + im.meter[k].reduce((x, y) => x + y, 0), 0);
  assert(Math.abs(tot - 5239.8) < 0.5, "real csv kWh total " + tot);
  console.log("REAL CSV OK", tot.toFixed(1), "kWh; baseload", E.baseloadByMonth(im.meter));
}

// Reviewer assignments: give the unbooked rise to Just Football, and the "booked but no rise" session to Hemsworth
const ub = res.flags.find((f) => f.type === "unbooked");
const nm = res.flags.find((f) => f.type === "nomatch");
const resA = E.allocate(meter, cal, { ...params, assignments: { [E.flagKey(ub)]: "jf" } });
assert(Math.abs((resA.kwh.jf - res.kwh.jf) - ub.kwh) < 1e-6, "assigned unbooked kWh to JF " + (resA.kwh.jf - res.kwh.jf) + " vs " + ub.kwh);
assert(Math.abs((resA.kwh.cic - res.kwh.cic) + ub.kwh) < 1e-6, "CIC loses it");
assert(resA.flags.find((f) => f.type === "unbooked").assigned === "jf", "flag shows assignment");
assert(Math.abs(resA.kwh.jf + resA.kwh.hmw + resA.kwh.cic - resA.kwh.total) < 1e-6, "kWh conserved after assignment");
const invA = E.buildInvoice(resA, params);
assert(invA.lines.some((l) => l.cal === "assigned" && l.day === "2026-11-13"), "invoice has assigned line");
const resB = E.allocate(meter, cal, { ...params, assignments: { [E.flagKey(nm)]: "hmw" } });
assert(resB.flags.find((f) => f.type === "nomatch").assigned === "hmw" && Math.abs(resB.kwh.total - res.kwh.total) < 1e-9, "nomatch assignment recorded, no phantom kWh");
assert(E.invoiceCsv(invA).includes("Fri 13 Nov 2026"), "weekday in CSV: " + E.invoiceCsv(invA).split("\n").find((l) => l.includes("Nov 2026")));
console.log("ASSIGN OK");

// Back-to-back bookings on one pitch (JF until 19:30, Hemsworth from 19:30) must not report an overlap
const cal3 = { p1: [{ id: "a", who: "jf", days: [4], start: "17:30", end: "19:30" }, { id: "b", who: "hmw", days: [4], start: "19:30", end: "21:00" }], p2: [], bld: [] };
const m3 = {}; for (const k of E.listDays("2026-11-05", "2026-11-05")) { m3[k] = Array(48).fill(0.15); for (let i = 35; i < 42; i++) m3[k][i] += 4; }
const r3 = E.allocate(m3, cal3, { ...params, from: "2026-11-05", to: "2026-11-05", base: 0.15, loads: { p1: 4, p2: 0 } });
assert(!r3.flags.some((f) => f.type === "overlap"), "no overlap flag at handover");
const sl = (i) => r3.slots.find((x) => x.i === i);
assert(sl(38).jf > 3.9 && sl(38).hmw === 0, "19:00 slot is JF only");
assert(sl(39).hmw > 3.9 && sl(39).jf === 0, "19:30 slot is Hemsworth only");
// Genuine double booking is still flagged
const cal4 = { p1: [{ id: "a", who: "jf", days: [4], start: "19:00", end: "20:00" }, { id: "b", who: "hmw", days: [4], start: "19:30", end: "21:00" }], p2: [], bld: [] };
const r4 = E.allocate(m3, cal4, { ...params, from: "2026-11-05", to: "2026-11-05", base: 0.15, loads: { p1: 4, p2: 0 } });
assert(r4.flags.some((f) => f.type === "overlap"), "real overlap still flagged");
console.log("HANDOVER OK");

// Notes show on the invoice line; workings explain standing charge and half hours
const keyU = E.flagKey(ub);
const params5 = { ...params, assignments: { [keyU]: "jf" }, notes: { [keyU]: "Coach and players using the changing rooms (checked on CCTV)" }, standingChanges: [{ from: "2026-11-21", pence: 120 }] };
const r5 = E.allocate(meter, cal, params5);
const inv5 = E.buildInvoice(r5, params5);
const l5 = inv5.lines.find((l) => l.cal === "assigned");
assert(l5 && l5.label.includes("CCTV") && l5.meterKwh > 0 && l5.alwaysOnKwh > 0, "note on invoice line");
const w5 = E.buildWorkings(r5, params5, inv5, { measured: { p1: { load: 4, slots: 48, sessions: 13 } } });
assert(w5.standing.segments.length === 2 && Math.abs(w5.standing.segments.reduce((a, x) => a + x.amount, 0) - w5.standing.total) < 0.011, "standing segments add up");
assert(Math.abs(w5.kwh.alwaysOn + w5.kwh.cicOther + w5.kwh.hmw + w5.kwh.jf - w5.kwh.site) < 0.3, "workings kWh add up");
assert(w5.halfHours.length > 100 && E.halfHourCsv(w5).split("\n").length === w5.halfHours.length + 1, "half-hour csv");
assert(w5.flags.some((f) => f.note.includes("CCTV")), "flag note kept");
console.log("WORKINGS OK", w5.halfHours.length, "half hours");
