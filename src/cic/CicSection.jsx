import { useState, useEffect, useMemo } from "react";
import { ref, onValue, update, push, set } from "firebase/database";
import * as E from "./energyEngine";

// ── Shared look (matches the admin panel) ────────────────────────────────────
const C = {
  input: { background: "#0d0c22", border: "1px solid #347ebf44", borderRadius: 6, color: "#fff", padding: "7px 10px", fontSize: 13, width: "100%", fontFamily: "Barlow, sans-serif", outline: "none", boxSizing: "border-box" },
  label: { fontSize: 11, color: "#8899bb", fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 4 },
  btn: { border: "none", borderRadius: 7, padding: "8px 16px", fontFamily: "Barlow Condensed, sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 1, cursor: "pointer" },
  card: { background: "#191740", border: "1px solid #347ebf33", borderRadius: 12, padding: 16, marginBottom: 16 },
  h: { fontFamily: "Barlow Condensed, sans-serif", fontSize: 18, fontWeight: 900, color: "#fff", margin: "0 0 10px" },
  muted: { fontSize: 12, color: "#8899bb", lineHeight: 1.5 },
  th: { textAlign: "left", fontSize: 11, color: "#8899bb", letterSpacing: 1, padding: "6px 8px", borderBottom: "1px solid #ffffff14" },
  td: { fontSize: 13, color: "#dde6f5", padding: "6px 8px", borderBottom: "1px solid #ffffff08" },
};
const primary = { ...C.btn, background: "#347ebf", color: "#fff" };
const ghost = { ...C.btn, background: "#ffffff11", color: "#aabbcc", border: "1px solid #ffffff15" };
const danger = { ...C.btn, background: "#ef444422", color: "#ef4444", border: "1px solid #ef444444" };

const WHO = { jf: "Just Football", hmw: "Hemsworth", cic: "HMWFC CIC" };
const CALS = [["p1", "Pitch One floodlights"], ["p2", "Pitch Two floodlights"], ["bld", "Building"]];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const gbp = (n) => "£" + (n || 0).toFixed(2);
const kwhf = (n) => (n || 0).toFixed(1);
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const toArr = (v) => (Array.isArray(v) ? v.filter(Boolean) : v ? Object.values(v) : []);
const norm48 = (v) => Array.from({ length: 48 }, (_, i) => (v && typeof v[i] === "number" ? v[i] : null));
export const emailKey = (email) => (email || "").toLowerCase().replace(/[.@]/g, "_");
const uid = () => Math.random().toString(36).slice(2, 10);
const sub = (db, path, cb) => onValue(ref(db, path), (s) => cb(s.val()), () => cb(null));

// Home fixtures create Hemsworth sessions on Pitch Two: kick-off minus 1h to plus 2h.
function fixtureEntries(fixtures) {
  const out = [];
  for (const f of toArr(fixtures)) {
    if (!f || !f.home || !f.home.includes("Hemsworth") || !/^\d{4}-\d{2}-\d{2}$/.test(f.date || "")) continue;
    const m = String(f.time || "15:00").match(/(\d{1,2})[:.](\d{2})/);
    const ko = m ? +m[1] * 60 + +m[2] : 15 * 60;
    const f2 = (mins) => `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    out.push({ id: "fx" + (f.id ?? f.date), who: "hmw", date: f.date, start: f2(Math.max(0, ko - 60)), end: f2(Math.min(24 * 60, ko + 120)), note: `Home match v ${f.away}`, fixture: true });
  }
  return out;
}

function Field({ label, children, w }) { return <div style={{ flex: w || 1, minWidth: 90 }}><label style={C.label}>{label}</label>{children}</div>; }

// ── Calendars ────────────────────────────────────────────────────────────────
function Calendars({ db, cal, canEdit, fixtures, user }) {
  const blank = { who: "jf", kind: "recurring", days: [], start: "18:00", end: "20:00", from: "", to: "", date: "", note: "" };
  const [form, setForm] = useState({ p1: { ...blank }, p2: { ...blank, who: "hmw" }, bld: { ...blank, start: "09:00", end: "15:00", days: [1, 2, 3, 4, 5] } });
  const fx = useMemo(() => fixtureEntries(fixtures), [fixtures]);
  const upd = (c, k, v) => setForm((f) => ({ ...f, [c]: { ...f[c], [k]: v } }));

  const add = async (c) => {
    const f = form[c]; const id = uid();
    const e = { id, who: f.who, start: f.start, end: f.end, note: f.note, addedBy: user.email };
    if (f.kind === "recurring") { if (!f.days.length) return alert("Pick at least one day."); e.days = f.days; if (f.from) e.from = f.from; if (f.to) e.to = f.to; }
    else { if (!f.date) return alert("Pick a date."); e.date = f.date; if (f.kind === "cancel") { e.cancel = true; } }
    if (f.start >= f.end) return alert("End time must be after the start time.");
    await set(ref(db, `cic/calendars/${c}/${id}`), e);
    push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action: `calendar ${c} add`, detail: e });
  };
  const del = async (c, e) => {
    if (!window.confirm("Remove this entry?")) return;
    await set(ref(db, `cic/calendars/${c}/${e.id}`), null);
    push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action: `calendar ${c} remove`, detail: e });
  };

  return (
    <div>
      <div style={C.card}><div style={C.muted}>The calendars say <b>who</b> is responsible for each period. The meter says <b>how much</b>. Home fixtures from the app are added to Pitch Two automatically as Hemsworth sessions (kick-off minus 1 hour to plus 2 hours). The CIC never needs a weekday booking.</div></div>
      {CALS.map(([c, title]) => {
        const entries = toArr(cal[c]).sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.start || "").localeCompare(b.start || ""));
        const f = form[c];
        return (
          <div key={c} style={C.card}>
            <h3 style={C.h}>{title}</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 12 }}>
              <thead><tr><th style={C.th}>WHO</th><th style={C.th}>WHEN</th><th style={C.th}>TIME</th><th style={C.th}>NOTE</th><th style={C.th} /></tr></thead>
              <tbody>
                {entries.length === 0 && <tr><td style={C.td} colSpan={5}>Nothing booked yet.</td></tr>}
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td style={C.td}>{e.cancel ? "❌ Cancel" : WHO[e.who]}</td>
                    <td style={C.td}>{e.date ? e.date : (e.days || []).map((d) => DAYS[d]).join(" ") + (e.from || e.to ? ` (${e.from || "…"} → ${e.to || "…"})` : "")}</td>
                    <td style={C.td}>{e.start}–{e.end}</td>
                    <td style={C.td}>{e.note}</td>
                    <td style={C.td}>{canEdit && <button style={danger} onClick={() => del(c, e)}>✕</button>}</td>
                  </tr>
                ))}
                {c === "p2" && fx.length > 0 && <tr><td style={{ ...C.td, color: "#8899bb" }} colSpan={5}>+ {fx.length} home fixtures added automatically from the Fixtures list (Hemsworth)</td></tr>}
              </tbody>
            </table>
            {canEdit && (
              <div style={{ borderTop: "1px solid #ffffff0f", paddingTop: 12 }}>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
                  <Field label="Type"><select style={C.input} value={f.kind} onChange={(e) => upd(c, "kind", e.target.value)}><option value="recurring">Weekly</option><option value="once">One-off</option><option value="cancel">Cancel a day</option></select></Field>
                  {f.kind !== "cancel" && <Field label="Who"><select style={C.input} value={f.who} onChange={(e) => upd(c, "who", e.target.value)}>{Object.entries(WHO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>}
                  <Field label="From time"><input type="time" style={C.input} value={f.start} onChange={(e) => upd(c, "start", e.target.value)} /></Field>
                  <Field label="To time"><input type="time" style={C.input} value={f.end} onChange={(e) => upd(c, "end", e.target.value)} /></Field>
                  {f.kind === "recurring" ? (<>
                    <Field label="Starts (optional)"><input type="date" style={C.input} value={f.from} onChange={(e) => upd(c, "from", e.target.value)} /></Field>
                    <Field label="Ends (optional)"><input type="date" style={C.input} value={f.to} onChange={(e) => upd(c, "to", e.target.value)} /></Field>
                  </>) : <Field label="Date"><input type="date" style={C.input} value={f.date} onChange={(e) => upd(c, "date", e.target.value)} /></Field>}
                  <Field label="Note" w={2}><input style={C.input} value={f.note} onChange={(e) => upd(c, "note", e.target.value)} placeholder="Optional" /></Field>
                </div>
                {f.kind === "recurring" && (
                  <div style={{ display: "flex", gap: 6, margin: "10px 0", flexWrap: "wrap" }}>
                    {DAYS.map((d, i) => { const on = f.days.includes(i); return <button key={d} onClick={() => upd(c, "days", on ? f.days.filter((x) => x !== i) : [...f.days, i])} style={{ ...ghost, padding: "6px 12px", background: on ? "#347ebf" : "#ffffff11", color: on ? "#fff" : "#aabbcc" }}>{d}</button>; })}
                  </div>
                )}
                <button style={{ ...primary, marginTop: 8 }} onClick={() => add(c)}>+ Add to {title}</button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Meter import ─────────────────────────────────────────────────────────────
function MeterImport({ db, meterDays, canEdit, user }) {
  const [rows, setRows] = useState(null);
  const [map, setMap] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const onFile = (file) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => { const parsed = E.parseCsv(String(r.result)); setRows(parsed); setMap(E.guessMapping(parsed)); setMsg(""); };
    r.readAsText(file);
  };
  const preview = useMemo(() => (rows && map ? E.importReadings(rows.slice(0, 400), map) : null), [rows, map]);
  const doImport = async () => {
    setBusy(true);
    try {
      const res = E.importReadings(rows, map);
      if (!res.days.length) { setMsg("No readings found. Check the column settings."); setBusy(false); return; }
      const patch = {};
      for (const k of res.days) for (let i = 0; i < 48; i++) if (res.meter[k][i] != null) patch[`cic/meter/${k}/${i}`] = res.meter[k][i];
      const keys = Object.keys(patch);
      for (let n = 0; n < keys.length; n += 4000) { const part = {}; keys.slice(n, n + 4000).forEach((k) => (part[k] = patch[k])); await update(ref(db), part); }
      push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action: "meter import", detail: { days: res.days.length, first: res.days[0], last: res.days[res.days.length - 1], bad: res.bad } });
      setMsg(`Imported ${res.count} readings across ${res.days.length} days (${res.days[0]} to ${res.days[res.days.length - 1]}). ${res.bad} rows skipped.`);
      setRows(null); setMap(null);
    } catch (e) { setMsg("Import failed: " + e.message); }
    setBusy(false);
  };
  const sel = (k, v) => setMap((m) => ({ ...m, [k]: v }));
  const cols = rows ? rows[0].map((c, i) => <option key={i} value={i}>{i + 1}: {map.header ? c || "(blank)" : rows[0][i]}</option>) : null;

  return (
    <div style={C.card}>
      <h3 style={C.h}>1 · Half-hourly meter data</h3>
      <div style={C.muted}>{meterDays.length ? `${meterDays.length} days stored (${meterDays[0]} to ${meterDays[meterDays.length - 1]}).` : "No meter data yet."} Importing again overwrites the same half hours, so overlapping files are safe.</div>
      {canEdit && <div style={{ marginTop: 10 }}><input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files[0])} style={{ color: "#aabbcc", fontSize: 13 }} /></div>}
      {rows && map && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Field label="Layout"><select style={C.input} value={map.mode} onChange={(e) => sel("mode", e.target.value)}><option value="long">One reading per row</option><option value="wide">One day per row (48 columns)</option></select></Field>
            <Field label="First row is a header"><select style={C.input} value={map.header ? "1" : "0"} onChange={(e) => sel("header", e.target.value === "1")}><option value="1">Yes</option><option value="0">No</option></select></Field>
            {map.mode === "long" ? (<>
              <Field label="Start time column"><select style={C.input} value={map.tsCol} onChange={(e) => sel("tsCol", +e.target.value)}>{cols}</select></Field>
              <Field label="kWh column"><select style={C.input} value={map.kwhCol} onChange={(e) => sel("kwhCol", +e.target.value)}>{cols}</select></Field>
            </>) : (<>
              <Field label="Date column"><select style={C.input} value={map.dateCol} onChange={(e) => sel("dateCol", +e.target.value)}>{cols}</select></Field>
              <Field label="First half-hour column"><select style={C.input} value={map.firstSlotCol} onChange={(e) => sel("firstSlotCol", +e.target.value)}>{cols}</select></Field>
            </>)}
            <Field label="Units"><select style={C.input} value={map.unit} onChange={(e) => sel("unit", e.target.value)}><option value="kwh">kWh</option><option value="wh">Wh</option></select></Field>
          </div>
          <div style={{ ...C.muted, margin: "10px 0" }}>Preview of the first rows: {preview && preview.days.length ? `${preview.count} readings read, ${preview.bad} skipped, first day ${preview.days[0]}.` : "nothing readable with these settings."}</div>
          <div style={{ overflowX: "auto", marginBottom: 10 }}><table style={{ borderCollapse: "collapse" }}><tbody>{rows.slice(0, 4).map((r, i) => <tr key={i}>{r.slice(0, 6).map((c, j) => <td key={j} style={{ ...C.td, whiteSpace: "nowrap" }}>{c}</td>)}</tr>)}</tbody></table></div>
          <button style={primary} disabled={busy} onClick={doImport}>{busy ? "Importing…" : "Import to CIC"}</button>
          <button style={{ ...ghost, marginLeft: 8 }} onClick={() => { setRows(null); setMap(null); }}>Cancel</button>
        </div>
      )}
      {msg && <div style={{ ...C.muted, color: "#10b981", marginTop: 10 }}>{msg}</div>}
    </div>
  );
}

// ── Energy: calculate, review, invoice ──────────────────────────────────────
const monthStart = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
const monthEnd = (d) => E.dayKey(new Date(d.getFullYear(), d.getMonth() + 1, 0));

function InvoiceView({ inv, onCsv }) {
  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={C.th}>DATE</th><th style={C.th}>WHAT</th><th style={C.th}>TIME</th><th style={{ ...C.th, textAlign: "right" }}>kWh</th><th style={{ ...C.th, textAlign: "right" }}>RATE</th><th style={{ ...C.th, textAlign: "right" }}>AMOUNT</th></tr></thead>
          <tbody>
            {inv.lines.map((l, i) => <tr key={i}><td style={C.td}>{l.day}</td><td style={C.td}>{l.label}</td><td style={C.td}>{hhmm(l.from)}–{hhmm(l.to)}</td><td style={{ ...C.td, textAlign: "right" }}>{l.kwh.toFixed(2)}</td><td style={{ ...C.td, textAlign: "right" }}>{l.rate}p</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(l.net)}</td></tr>)}
            <tr><td style={C.td} colSpan={3}>Standing charge share: {(inv.standing.pct * 100).toFixed(1)}% of {gbp(inv.standing.total)} (your share of the kWh used in the period)</td><td style={C.td} /><td style={C.td} /><td style={{ ...C.td, textAlign: "right" }}>{gbp(inv.standing.net)}</td></tr>
            <tr><td style={{ ...C.td, fontWeight: 700 }} colSpan={5}>Net</td><td style={{ ...C.td, textAlign: "right", fontWeight: 700 }}>{gbp(inv.net)}</td></tr>
            <tr><td style={C.td} colSpan={5}>VAT {inv.vatPct}%</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(inv.vat)}</td></tr>
            <tr><td style={{ ...C.td, fontWeight: 900, color: "#fff" }} colSpan={5}>TOTAL DUE</td><td style={{ ...C.td, textAlign: "right", fontWeight: 900, color: "#fff" }}>{gbp(inv.gross)}</td></tr>
          </tbody>
        </table>
      </div>
      <button style={{ ...ghost, marginTop: 10 }} onClick={onCsv}>⬇ Download CSV</button>
    </div>
  );
}

function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = name; a.click();
}

function Energy({ db, user, role, meter, cal, fixtures, bills }) {
  const canEdit = role === "admin" || role === "finance";
  const today = new Date(); const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const [from, setFrom] = useState(monthStart(prev));
  const [to, setTo] = useState(monthEnd(prev));
  const [rates, setRates] = useState([{ start: "00:00", end: "24:00", pence: "" }]);
  const [standing, setStanding] = useState("");
  const [vat, setVat] = useState("20");
  const [grace, setGrace] = useState("15");
  const [loadOv, setLoadOv] = useState({ p1: "", p2: "" });
  const [baseOv, setBaseOv] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState([]);
  const [dismissed, setDismissed] = useState([]);
  const [res, setRes] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [supplierBill, setSupplierBill] = useState("");

  const meterDays = useMemo(() => Object.keys(meter).sort(), [meter]);
  const fullCal = useMemo(() => ({
    p1: toArr(cal.p1), bld: toArr(cal.bld),
    p2: [...toArr(cal.p2), ...fixtureEntries(fixtures)],
  }), [cal, fixtures]);
  const baseMap = useMemo(() => E.baseloadByMonth(meter), [meter]);
  const measured = useMemo(() => (meterDays.length ? E.measureLoads(meter, fullCal, baseMap, meterDays[0], meterDays[meterDays.length - 1]) : { p1: null, p2: null }), [meter, fullCal, baseMap, meterDays]);

  const periodMonths = useMemo(() => [...new Set(E.listDays(from, to).map((k) => k.slice(0, 7)))], [from, to]);
  const baseUsed = baseOv !== "" ? +baseOv : null;
  const params = () => ({
    from, to, graceMin: +grace || 0,
    base: baseUsed != null ? baseUsed : baseMap,
    loads: { p1: loadOv.p1 !== "" ? +loadOv.p1 : measured.p1?.load ?? 0, p2: loadOv.p2 !== "" ? +loadOv.p2 : measured.p2?.load ?? 0 },
    rates: rates.map((r) => ({ ...r, pence: +r.pence || 0 })),
    standingPencePerDay: +standing || 0, vatPct: +vat || 0, confirmed,
  });

  const calc = () => {
    const days = E.listDays(from, to);
    if (!days.some((k) => meter[k])) return alert("No meter data for that period.");
    if (!rates.some((r) => +r.pence > 0)) return alert("Enter the unit rate from the supplier bill (pence per kWh).");
    if (baseUsed == null && !periodMonths.every((m) => baseMap[m] != null)) return alert("Not enough overnight readings to estimate the always-on load. Enter it manually.");
    const p = params();
    if (!p.loads.p1 && !p.loads.p2) return alert("Floodlight loads could not be measured from clean sessions. Enter them manually or add Hemsworth training sessions to the calendars.");
    const r = E.allocate(meterWithKeys(meter), fullCal, p);
    setRes({ r, p, inv: E.buildInvoice(r, p, "jf") });
  };
  const meterWithKeys = (m) => { const o = {}; for (const k of Object.keys(m)) o[k] = m[k]; return o; };

  useEffect(() => { if (res) calc(); /* recalc when confirmations change */ }, [confirmed]); // eslint-disable-line

  const log = (action, detail) => push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action, detail });
  const saveDraft = async () => {
    const id = openId || uid();
    await set(ref(db, `cic/bills/${id}`), {
      id, type: "electricity", status: "draft", period: { from, to }, createdBy: user.email, updatedAt: Date.now(),
      params: { ...res.p, base: baseUsed != null ? baseUsed : res.p.base },
      supplierBillTotal: supplierBill, overrideReason: reason, confirmed, dismissed,
      invoice: res.inv, summary: { kwh: res.r.kwh, cost: res.r.cost, standing: res.r.standing },
    });
    setOpenId(id); log("bill draft saved", { id, from, to });
  };
  const setStatus = async (b, status) => {
    const patch = { status, [`${status}At`]: Date.now(), [`${status}By`]: user.email };
    if (status === "approved") { const who = window.prompt("Committee approval: who approved and when? (e.g. 'Committee meeting 12 Jan 2027')"); if (!who) return; patch.approvalNote = who; }
    await update(ref(db, `cic/bills/${b.id}`), patch); log(`bill ${status}`, { id: b.id });
  };

  const needsReason = loadOv.p1 !== "" || loadOv.p2 !== "" || baseOv !== "";
  const pending = res ? res.r.flags.filter((f) => !(f.type !== "nomatch" && dismissed.includes(flagKey(f)))) : [];
  const monthList = toArr(bills).sort((a, b) => (b.period?.from || "").localeCompare(a.period?.from || ""));
  const frozen = (b) => b.status === "approved" || b.status === "issued";

  return (
    <div>
      <MeterImport db={db} meterDays={meterDays} canEdit={canEdit} user={user} />

      {canEdit && (
        <div style={C.card}>
          <h3 style={C.h}>2 · Bill period and supplier rates</h3>
          <div style={C.muted}>Take the rates from the CIC's supplier bill. They are saved with the invoice, so later rate changes never alter an old invoice. Gas and water are not calculated yet: record them as manual bills in the ledger when that tab arrives.</div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
            <Field label="Period from"><input type="date" style={C.input} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="Period to"><input type="date" style={C.input} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            <Field label="Standing charge (p/day)"><input style={C.input} inputMode="decimal" value={standing} onChange={(e) => setStanding(e.target.value)} placeholder="e.g. 60.5" /></Field>
            <Field label="VAT %"><input style={C.input} inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} /></Field>
            <Field label="Grace (minutes)"><input style={C.input} inputMode="numeric" value={grace} onChange={(e) => setGrace(e.target.value)} /></Field>
            <Field label="Supplier bill total (£, for checking)"><input style={C.input} inputMode="decimal" value={supplierBill} onChange={(e) => setSupplierBill(e.target.value)} /></Field>
          </div>
          <label style={{ ...C.label, marginTop: 12 }}>Unit rate bands (pence per kWh)</label>
          {rates.map((r, i) => (
            <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, alignItems: "center" }}>
              <input type="time" style={{ ...C.input, width: 110 }} value={r.start} onChange={(e) => setRates(rates.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
              <span style={C.muted}>to</span>
              <input style={{ ...C.input, width: 90 }} value={r.end} onChange={(e) => setRates(rates.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} placeholder="24:00" />
              <input style={{ ...C.input, width: 110 }} inputMode="decimal" value={r.pence} onChange={(e) => setRates(rates.map((x, j) => (j === i ? { ...x, pence: e.target.value } : x)))} placeholder="p/kWh" />
              {rates.length > 1 && <button style={danger} onClick={() => setRates(rates.filter((_, j) => j !== i))}>✕</button>}
            </div>
          ))}
          <button style={ghost} onClick={() => setRates([...rates, { start: "00:00", end: "07:00", pence: "" }])}>+ Add a rate band (e.g. night rate)</button>

          <h3 style={{ ...C.h, marginTop: 18 }}>Measured loads (from the meter)</h3>
          <div style={C.muted}>Always-on load is the quietest quarter of overnight readings each month. Floodlight loads are the typical rise during clean sessions (one pitch only, building not booked by Just Football).</div>
          <table style={{ borderCollapse: "collapse", margin: "8px 0" }}>
            <tbody>
              <tr><td style={C.td}>Always-on (kWh per half hour)</td><td style={C.td}>{periodMonths.map((m) => `${m}: ${baseMap[m] != null ? baseMap[m].toFixed(3) : "n/a"}`).join(" · ")}</td><td style={C.td}><input style={{ ...C.input, width: 90 }} placeholder="override" value={baseOv} onChange={(e) => setBaseOv(e.target.value)} /></td></tr>
              <tr><td style={C.td}>Pitch One (kWh per half hour)</td><td style={C.td}>{measured.p1 ? `${measured.p1.load.toFixed(2)} (from ${measured.p1.slots} slots, ${measured.p1.sessions} sessions)` : "not measurable yet"}</td><td style={C.td}><input style={{ ...C.input, width: 90 }} placeholder="override" value={loadOv.p1} onChange={(e) => setLoadOv({ ...loadOv, p1: e.target.value })} /></td></tr>
              <tr><td style={C.td}>Pitch Two (kWh per half hour)</td><td style={C.td}>{measured.p2 ? `${measured.p2.load.toFixed(2)} (from ${measured.p2.slots} slots, ${measured.p2.sessions} sessions)` : "not measurable yet"}</td><td style={C.td}><input style={{ ...C.input, width: 90 }} placeholder="override" value={loadOv.p2} onChange={(e) => setLoadOv({ ...loadOv, p2: e.target.value })} /></td></tr>
            </tbody>
          </table>
          {needsReason && <Field label="Reason for manual override (recorded with the bill)"><input style={C.input} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
          <button style={{ ...primary, marginTop: 12 }} onClick={() => { setConfirmed([]); setDismissed([]); setOpenId(null); setTimeout(calc, 0); }}>Calculate</button>
        </div>
      )}

      {res && (
        <>
          <div style={C.card}>
            <h3 style={C.h}>3 · Who used what ({res.r.params.from} to {res.r.params.to})</h3>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={C.th}>WHO</th><th style={{ ...C.th, textAlign: "right" }}>kWh</th><th style={{ ...C.th, textAlign: "right" }}>USAGE £</th><th style={{ ...C.th, textAlign: "right" }}>STANDING £</th><th style={{ ...C.th, textAlign: "right" }}>TOTAL £</th><th style={C.th}>TREATMENT</th></tr></thead>
              <tbody>
                {[["jf", "Invoiced"], ["hmw", "Tracked, covered by CIC"], ["cic", "CIC (always-on and own use)"]].map(([w, t]) => (
                  <tr key={w}><td style={C.td}>{WHO[w]}</td><td style={{ ...C.td, textAlign: "right" }}>{kwhf(res.r.kwh[w])}</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(res.r.cost[w])}</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(res.r.standing[w])}</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(res.r.cost[w] + res.r.standing[w])}</td><td style={C.td}>{t}</td></tr>
                ))}
                <tr><td style={{ ...C.td, fontWeight: 700 }}>Total</td><td style={{ ...C.td, textAlign: "right", fontWeight: 700 }}>{kwhf(res.r.kwh.total)}</td><td style={{ ...C.td, textAlign: "right", fontWeight: 700 }}>{gbp(res.r.cost.total)}</td><td style={{ ...C.td, textAlign: "right", fontWeight: 700 }}>{gbp(res.r.standing.total)}</td><td style={{ ...C.td, textAlign: "right", fontWeight: 700 }}>{gbp(res.r.cost.total + res.r.standing.total)}</td><td style={C.td} /></tr>
              </tbody>
            </table>
            {res.r.missing > 0 && <div style={{ ...C.muted, color: "#f59e0b", marginTop: 8 }}>⚠ {res.r.missing} half hours in this period have no meter reading and are not included.</div>}
            {supplierBill !== "" && <div style={{ ...C.muted, marginTop: 8 }}>Supplier bill £{(+supplierBill).toFixed(2)} vs calculated total {gbp(res.r.cost.total + res.r.standing.total)} (difference {gbp(+supplierBill - (res.r.cost.total + res.r.standing.total))}, usually VAT, rounding or missing readings).</div>}
            <div style={{ ...C.muted, marginTop: 8 }}>Hemsworth's share is not invoiced. It is shown so the CIC can record the support it gives the club, which must be disclosed in the CIC34 report and agreed by the board.</div>
          </div>

          <div style={C.card}>
            <h3 style={C.h}>4 · Review list ({pending.length})</h3>
            {pending.length === 0 && <div style={C.muted}>Nothing to review. Every meter rise matches a booking.</div>}
            {pending.slice(0, 80).map((f, i) => (
              <div key={i} style={{ borderBottom: "1px solid #ffffff0f", padding: "8px 0", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div style={{ fontSize: 13, color: "#fff", fontWeight: 700 }}>{f.type === "unbooked" ? "Rise with no booking" : f.type === "nomatch" ? "Booked, no rise on the meter" : "Overlapping bookings"} · {f.day} {hhmm(f.startMs)}–{hhmm(f.endMs)}{f.pitch ? ` · ${f.pitch === "p1" ? "Pitch One" : "Pitch Two"}` : ""}</div>
                  <div style={C.muted}>{f.note}{f.kwh ? ` (${f.kwh.toFixed(1)} kWh above always-on)` : ""}</div>
                </div>
                {canEdit && f.type === "nomatch" && <button style={ghost} onClick={() => setConfirmed([...confirmed, f.key])}>Confirm and charge</button>}
                {canEdit && f.type !== "nomatch" && <button style={ghost} onClick={() => setDismissed([...dismissed, flagKey(f)])}>Reviewed</button>}
              </div>
            ))}
            {pending.length > 80 && <div style={C.muted}>…and {pending.length - 80} more.</div>}
            <div style={{ ...C.muted, marginTop: 8 }}>Unbooked rises are not charged. Talk to Just Football, then add a booking to the calendar (one-off) if it should be billed and recalculate.</div>
          </div>

          <div style={C.card}>
            <h3 style={C.h}>5 · Invoice to Just Football (draft)</h3>
            <InvoiceView inv={res.inv} onCsv={() => download(`JF-electricity-${from}-to-${to}.csv`, E.invoiceCsv(res.inv))} />
            {canEdit && <div style={{ marginTop: 12 }}><button style={primary} onClick={saveDraft}>💾 Save as draft</button>{openId && <span style={{ ...C.muted, marginLeft: 10 }}>Saved. Approve it below.</span>}</div>}
          </div>
        </>
      )}

      <div style={C.card}>
        <h3 style={C.h}>Saved invoices</h3>
        {monthList.length === 0 && <div style={C.muted}>None yet.</div>}
        {monthList.map((b) => (
          <details key={b.id} style={{ borderBottom: "1px solid #ffffff0f", padding: "8px 0" }}>
            <summary style={{ cursor: "pointer", color: "#fff", fontSize: 14 }}>
              {b.period?.from} to {b.period?.to} · {gbp(b.invoice?.gross)} · <span style={{ color: b.status === "issued" ? "#10b981" : b.status === "approved" ? "#347ebf" : "#f59e0b" }}>{String(b.status).toUpperCase()}</span>
            </summary>
            <div style={{ marginTop: 10 }}>
              {b.approvalNote && <div style={C.muted}>Approved by {b.approvedBy}: {b.approvalNote}</div>}
              {b.overrideReason && <div style={C.muted}>Override reason: {b.overrideReason}</div>}
              {b.invoice && <InvoiceView inv={b.invoice} onCsv={() => download(`JF-electricity-${b.period.from}-to-${b.period.to}.csv`, E.invoiceCsv(b.invoice))} />}
              {canEdit && (
                <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                  {b.status === "draft" && <button style={primary} onClick={() => setStatus(b, "approved")}>Mark committee-approved</button>}
                  {b.status === "approved" && <button style={primary} onClick={() => setStatus(b, "issued")}>Mark issued</button>}
                  {b.status === "draft" && role === "admin" && <button style={danger} onClick={async () => { if (window.confirm("Delete this draft?")) { await set(ref(db, `cic/bills/${b.id}`), null); log("bill draft deleted", { id: b.id }); } }}>Delete draft</button>}
                </div>
              )}
              {frozen(b) && <div style={{ ...C.muted, marginTop: 8 }}>Approved and issued invoices are frozen and cannot be changed.</div>}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}
const flagKey = (f) => `${f.type}|${f.day}|${f.startMs}`;

// ── Access (admin only) ─────────────────────────────────────────────────────
function Access({ db, access, user }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("finance");
  const list = Object.entries(access || {}).map(([k, v]) => ({ k, ...v }));
  const add = async () => {
    const em = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(em)) return alert("Enter a valid email address.");
    await set(ref(db, `cicAccess/${emailKey(em)}`), { email: em, role, addedBy: user.email, addedAt: Date.now() });
    push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action: "access set", detail: { email: em, role } });
    setEmail("");
  };
  const remove = async (a) => {
    if (a.email === user.email.toLowerCase()) return alert("You can't remove your own access.");
    if (!window.confirm(`Remove CIC access for ${a.email}?`)) return;
    await set(ref(db, `cicAccess/${a.k}`), null);
    push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action: "access removed", detail: { email: a.email } });
  };
  return (
    <div style={C.card}>
      <h3 style={C.h}>Who can see the CIC section</h3>
      <div style={C.muted}><b>Admin</b>: everything, including this list and calendars. <b>Finance</b>: energy bills, meter data and invoices (read and write), calendars (read only). <b>Checks</b>: compliance checks only (arrives with that tab). People must sign in with the same Google email.</div>
      <table style={{ width: "100%", borderCollapse: "collapse", margin: "12px 0" }}>
        <tbody>{list.map((a) => <tr key={a.k}><td style={C.td}>{a.email}</td><td style={C.td}>{a.role}</td><td style={C.td}><button style={danger} onClick={() => remove(a)}>Remove</button></td></tr>)}</tbody>
      </table>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <Field label="Email" w={3}><input style={C.input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@gmail.com" /></Field>
        <Field label="Role"><select style={C.input} value={role} onChange={(e) => setRole(e.target.value)}><option value="admin">Admin</option><option value="finance">Finance</option><option value="checks">Checks</option></select></Field>
        <button style={primary} onClick={add}>Add / change</button>
      </div>
    </div>
  );
}

// ── Shell ────────────────────────────────────────────────────────────────────
export default function CicSection({ db, user, role, fixtures, onClose }) {
  const tabs = role === "checks" ? ["Checks"] : role === "finance" ? ["Energy", "Calendars"] : ["Energy", "Calendars", "Access"];
  const [tab, setTab] = useState(tabs[0]);
  const [meter, setMeter] = useState({});
  const [cal, setCal] = useState({});
  const [bills, setBills] = useState({});
  const [access, setAccess] = useState({});
  const canData = role === "admin" || role === "finance";

  useEffect(() => {
    if (!canData) return;
    const u = [
      sub(db, "cic/meter", (v) => { const o = {}; if (v) for (const k of Object.keys(v)) o[k] = norm48(v[k]); setMeter(o); }),
      sub(db, "cic/calendars", (v) => setCal(v || {})),
      sub(db, "cic/bills", (v) => setBills(v || {})),
    ];
    if (role === "admin") u.push(sub(db, "cicAccess", (v) => setAccess(v || {})));
    return () => u.forEach((f) => f());
  }, [db, role, canData]);

  return (
    <div style={{ position: "fixed", inset: 0, background: "#060514", zIndex: 100, display: "flex", flexDirection: "column" }}>
      <div style={{ background: "#191740", borderBottom: "2px solid #347ebf44", padding: "14px 24px", display: "flex", alignItems: "center", gap: 16 }}>
        <div>
          <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 18, fontWeight: 900, color: "#347ebf" }}>HMWFC CIC</div>
          <div style={{ fontSize: 11, color: "#8899bb", letterSpacing: 1 }}>{role.toUpperCase()} · {user.email}</div>
        </div>
        <button style={{ ...danger, marginLeft: "auto" }} onClick={onClose}>✕ Close</button>
      </div>
      <div style={{ background: "#191740", borderBottom: "1px solid #ffffff0f", padding: "0 24px", display: "flex", gap: 4, overflowX: "auto", flexShrink: 0 }}>
        {tabs.map((s) => <button key={s} onClick={() => setTab(s)} style={{ ...C.btn, borderRadius: 0, borderBottom: tab === s ? "2px solid #347ebf" : "2px solid transparent", color: tab === s ? "#347ebf" : "#8899bb", background: "none", padding: "12px 16px" }}>{s}</button>)}
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: 24, paddingBottom: 80 }}>
        {tab === "Energy" && <Energy db={db} user={user} role={role} meter={meter} cal={cal} fixtures={fixtures} bills={bills} />}
        {tab === "Calendars" && <Calendars db={db} cal={cal} canEdit={role === "admin"} fixtures={fixtures} user={user} />}
        {tab === "Access" && role === "admin" && <Access db={db} access={access} user={user} />}
        {tab === "Checks" && <div style={C.card}><h3 style={C.h}>Compliance checks</h3><div style={C.muted}>Coming next: due dates, alerts and sign-off for weekly, monthly and yearly checks.</div></div>}
      </div>
    </div>
  );
}
