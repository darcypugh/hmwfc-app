import { useState, useEffect, useMemo, useRef } from "react";
import { ref, onValue, update, push, set, runTransaction } from "firebase/database";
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

const big = { ...primary, width: "100%", minHeight: 50, fontSize: 16, borderRadius: 12 };
const bigGhost = { ...ghost, width: "100%", minHeight: 48, fontSize: 15, borderRadius: 12 };
const wrap = { maxWidth: 560, margin: "0 auto" };
// Supplier contract defaults (Valda, from 11 Sep 2026). Change them under the gear in Energy only if the supplier or tariff changes.
const DEFAULTS = { cycleDay: 11, standing: 1416, vat: 20, levy: 0.801, grace: 15, rates: [{ start: "00:00", end: "07:00", pence: 26.78 }, { start: "07:00", end: "24:00", pence: 38.58 }] };
function useNarrow() {
  const [n, setN] = useState(() => typeof window !== "undefined" && window.innerWidth < 640);
  useEffect(() => { const f = () => setN(window.innerWidth < 640); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  return n;
}
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = (k) => `${+k.slice(8)} ${MON3[+k.slice(5, 7) - 1]}`;
const shortRange = (a, b) => `${shortDay(a)} to ${shortDay(b)} ${b.slice(0, 4)}`;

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
const WCOL = { jf: "#ef4444", hmw: "#3b82f6", cic: "#10b981" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function Calendars({ db, cal, canEdit, fixtures, user }) {
  const [c, setC] = useState("p1");
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [who, setWho] = useState("jf");
  const [start, setStart] = useState("18:00");
  const [end, setEnd] = useState("20:00");
  const [days, setDays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [note, setNote] = useState("");
  const [r1, setR1] = useState(null);
  const [r2, setR2] = useState(null);
  const [sel, setSel] = useState(null);
  const [repeat, setRepeat] = useState(false); // no end date: repeat weekly
  const [adding, setAdding] = useState(false);
  const [step, setStep] = useState(1); // booking wizard: 1 date, 2 time, 3 who, 4 repeat, 5 review
  const [mode, setMode] = useState("once"); // once | until | open
  const narrow = useNarrow();
  const addRef = useRef(null);
  useEffect(() => { if (adding && addRef.current) setTimeout(() => addRef.current && addRef.current.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }, [adding, step]);
  const fx = useMemo(() => fixtureEntries(fixtures), [fixtures]);
  const entries = useMemo(() => [...toArr(cal[c]), ...(c === "p2" ? fx : [])], [cal, c, fx]);
  const y = month.getFullYear(), m = month.getMonth();
  const firstKey = E.dayKey(month), lastKey = E.dayKey(new Date(y, m + 1, 0));
  const sessionsByDay = useMemo(() => {
    const by = {};
    for (const s of E.expandSessions(entries, firstKey, lastKey)) (by[s.day] || (by[s.day] = [])).push(s);
    for (const k of Object.keys(by)) by[k].sort((a, b) => a.startMs - b.startMs);
    return by;
  }, [entries, firstKey, lastKey]);

  const lead = (month.getDay() + 6) % 7; // Monday first
  const nDays = new Date(y, m + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: nDays }, (_, i) => E.dayKey(new Date(y, m, i + 1)))];
  while (cells.length % 7) cells.push(null);
  const weeks = []; for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const to = r2 || r1;
  const inRange = (k) => r1 && k >= r1 && k <= to;
  const onDay = (k) => {
    setSel(k);
    if (!canEdit || !adding) return;
    if (step === 1) { setR1(k); setR2(null); }
    else if (step === 4 && mode === "until" && r1 && k >= r1) setR2(k);
  };
  const pickWeek = (w) => { const ks = w.filter(Boolean); setR1(ks[0]); setR2(ks[ks.length - 1]); setSel(ks[0]); };
  const shift = (n) => { setMonth(new Date(y, m + n, 1)); };

  const open = !!r1 && repeat; // repeating weekly with no end date
  const horizon = r1 ? E.dayKey(new Date(E.parseDay(r1).getTime() + 365 * 86400000)) : null;
  const rangeEnd = open ? horizon : to;
  const draft = () => {
    if (!r1) return null;
    const id = "new";
    if (r1 === to && !repeat) return { id, who, date: r1, start, end };
    return open ? { id, who, days, from: r1, start, end } : { id, who, days, from: r1, to, start, end };
  };
  const preview = useMemo(() => { const d = draft(); return d && start < end && (d.date || days.length) ? E.expandSessions([d], r1, rangeEnd) : []; }, [r1, r2, who, start, end, days, repeat]); // eslint-disable-line

  const audit = (action, detail) => push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action, detail });
  const book = async () => {
    if (!r1) return alert("Click a start date on the calendar, then an end date (click the same day twice for one day).");
    if (start >= end) return alert("The end time must be after the start time.");
    if (to < r1) return alert("The end date is before the start date.");
    if ((r1 !== to || repeat) && !days.length) return alert("Pick at least one weekday.");
    const e = { ...draft(), id: uid(), note, addedBy: user.email };
    const existing = E.expandSessions(entries, r1, rangeEnd);
    const clashes = preview.filter((n) => existing.some((o) => o.day === n.day && o.who !== n.who && o.startMs < n.endMs && o.endMs > n.startMs)).length;
    const msg = `Book ${open ? "a weekly booking with no end date (" + preview.length + " sessions in the next year)" : preview.length + " session" + (preview.length === 1 ? "" : "s")} for ${WHO[who]} on ${CALS.find((x) => x[0] === c)[1]}?` + (clashes ? `\n\n${clashes} of them overlap bookings by someone else. Overlaps on the same calendar are split equally and flagged for review.` : "");
    if (!window.confirm(msg)) return;
    await set(ref(db, `cic/calendars/${c}/${e.id}`), e);
    audit(`calendar ${c} add`, e);
    setR1(null); setR2(null); setNote(""); setRepeat(false); setAdding(false); setStep(1); setMode("once");
  };
  const removeEntry = async (id) => {
    const e = toArr(cal[c]).find((x) => x.id === id);
    if (!e || !window.confirm(e.date ? "Delete this booking?" : "Delete this whole recurring booking, for every day it covers?")) return;
    await set(ref(db, `cic/calendars/${c}/${id}`), null); audit(`calendar ${c} remove`, e);
  };
  const cancelDay = async (s) => {
    const e = { id: uid(), cancel: true, date: s.day, start: hm2(s.startMs), end: hm2(s.endMs), addedBy: user.email, note: "Cancelled" };
    await set(ref(db, `cic/calendars/${c}/${e.id}`), e); audit(`calendar ${c} cancel day`, e);
  };
  const hm2 = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const selSessions = sel ? sessionsByDay[sel] || [] : [];
  const selCancels = sel ? toArr(cal[c]).filter((x) => x.cancel && x.date === sel) : [];
  const todayKey = E.dayKey(new Date());
  const chip = (on, col) => ({ ...ghost, padding: "6px 12px", minHeight: 40, background: on ? col || "#347ebf" : "#ffffff11", color: on ? "#fff" : "#aabbcc" });
  const calName = CALS.find((x) => x[0] === c)[1];
  const cellH = narrow ? 46 : 64;
  const startAdd = () => { setAdding(true); setStep(1); setMode("once"); setRepeat(false); setR2(null); setR1(sel || todayKey); };
  const cancelAdd = () => { setAdding(false); setR1(null); setR2(null); setRepeat(false); setStep(1); setMode("once"); };
  const pickMode = (mo) => { setMode(mo); setRepeat(mo === "open"); if (mo !== "until") setR2(null); };
  const next = () => {
    if (step === 1) { if (!r1) return alert("Pick a date first."); setDays([E.parseDay(r1).getDay()]); setStep(2); }
    else if (step === 2) { if (start >= end) return alert("The end time must be after the start time."); setStep(3); }
    else if (step === 4) {
      if (mode === "until" && (!r2 || r2 <= r1)) return alert("Pick an end date after the start date.");
      if (mode !== "once" && !days.length) return alert("Pick at least one weekday.");
      setStep(5);
    } else setStep(step + 1);
  };
  const big2 = { ...bigGhost, textAlign: "left", padding: "12px 14px", minHeight: 56, lineHeight: 1.3 };
  const opt = (on) => ({ ...big2, background: on ? "#347ebf33" : "#ffffff11", border: on ? "2px solid #347ebf" : "1px solid #ffffff15", color: on ? "#fff" : "#dde6f5", marginBottom: 8, display: "block" });

  return (
    <div style={wrap}>
      <div style={{ display: "flex", background: "#ffffff0d", borderRadius: 12, padding: 3, marginBottom: 12 }}>
        {CALS.map(([k, t]) => <button key={k} onClick={() => { setC(k); setR1(null); setR2(null); setSel(null); setAdding(false); }} style={{ flex: 1, minHeight: 44, border: "none", borderRadius: 10, fontFamily: "Barlow Condensed, sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 0.5, cursor: "pointer", background: c === k ? "#347ebf" : "transparent", color: c === k ? "#fff" : "#8899bb" }}>{k === "p1" ? "Pitch 1" : k === "p2" ? "Pitch 2" : "Building"}</button>)}
      </div>

      <div style={C.card}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <button style={{ ...ghost, minHeight: 44, minWidth: 44 }} aria-label="Previous month" onClick={() => shift(-1)}>◀</button>
          <div style={{ ...C.h, margin: 0, flex: 1, textAlign: "center" }}>{MONTHS[m]} {y}</div>
          <button style={{ ...ghost, minHeight: 44, minWidth: 44 }} aria-label="Next month" onClick={() => shift(1)}>▶</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: canEdit && !narrow ? "34px repeat(7, 1fr)" : "repeat(7, 1fr)", gap: narrow ? 2 : 3 }}>
          {canEdit && !narrow && <div />}
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} style={{ ...C.th, textAlign: "center", padding: "4px 0", border: "none" }}>{narrow ? d[0] : d.toUpperCase()}</div>)}
          {weeks.map((w, wi) => (
            <div key={wi} style={{ display: "contents" }}>
              {canEdit && !narrow && <button title="Select this whole week" onClick={() => { if (!adding) setAdding(true); pickWeek(w); }} style={{ ...ghost, padding: 0, fontSize: 10, minHeight: cellH }}>WK</button>}
              {w.map((k, di) => {
                if (!k) return <div key={di} style={{ minHeight: cellH }} />;
                const ss = sessionsByDay[k] || []; const on = inRange(k);
                const whos = [...new Set(ss.map((x) => x.who))];
                return (
                  <div key={di} onClick={() => onDay(k)} style={{ minHeight: cellH, background: on ? "#347ebf33" : "#0d0c22", border: k === sel ? "1px solid #fff" : on ? "1px solid #347ebf" : k === todayKey ? "1px solid #f59e0b88" : "1px solid #ffffff10", borderRadius: 8, padding: 3, cursor: "pointer", display: "flex", flexDirection: "column", alignItems: narrow ? "center" : "stretch", justifyContent: narrow ? "center" : "flex-start", gap: 3, boxSizing: "border-box" }}>
                    <div style={{ fontSize: narrow ? 14 : 11, color: k === todayKey ? "#f59e0b" : narrow ? "#dde6f5" : "#8899bb", fontWeight: 700 }}>{+k.slice(8)}</div>
                    {narrow ? <div style={{ display: "flex", gap: 3, height: 6 }}>{whos.map((x) => <span key={x} style={{ width: 6, height: 6, borderRadius: 3, background: WCOL[x], display: "block" }} />)}</div> : <>
                      {ss.slice(0, 3).map((x, i) => <div key={i} style={{ background: WCOL[x.who], color: "#fff", fontSize: 9, borderRadius: 3, padding: "1px 3px", marginBottom: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{hm2(x.startMs)}–{hm2(x.endMs)}</div>)}
                      {ss.length > 3 && <div style={{ fontSize: 9, color: "#8899bb" }}>+{ss.length - 3} more</div>}
                    </>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap", marginTop: 12, fontSize: 12, color: "#aabbcc" }}>
          {Object.entries(WHO).map(([k, v]) => <span key={k}><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 5, background: WCOL[k], marginRight: 5 }} />{v}</span>)}
          <button style={{ ...ghost, padding: "2px 10px", fontSize: 12 }} onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setSel(todayKey); }}>Today</button>
        </div>
        {c === "p2" && fx.length > 0 && <div style={{ ...C.muted, marginTop: 8 }}>Home fixtures are added to Pitch Two automatically as Hemsworth sessions (kick-off minus 1 hour to plus 2 hours).</div>}
      </div>

      {canEdit && !adding && <button style={{ ...big, marginBottom: 16 }} onClick={startAdd}>+ Add booking</button>}

      {canEdit && adding && (
        <div style={C.card} ref={addRef}>
          <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
            <h3 style={{ ...C.h, margin: 0, flex: 1 }}>New booking</h3>
            <span style={C.muted}>Step {step} of 5</span>
          </div>
          <div style={{ display: "flex", gap: 4, marginBottom: 14 }}>{[1, 2, 3, 4, 5].map((n) => <span key={n} style={{ flex: 1, height: 4, borderRadius: 2, background: n <= step ? "#347ebf" : "#ffffff1a" }} />)}</div>
          <div style={{ ...C.muted, marginBottom: 12 }}>{calName}</div>

          {step === 1 && (<>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 10 }}>What date does it start?</div>
            <input type="date" style={{ ...C.input, minHeight: 52, fontSize: 18, width: "100%", minWidth: 0, boxSizing: "border-box", WebkitAppearance: "none", textAlign: "left" }} value={r1 || ""} onChange={(e) => { setR1(e.target.value || null); setR2(null); }} />
            <div style={{ ...C.muted, marginTop: 8 }}>You can also tap a day on the calendar above.</div>
          </>)}

          {step === 2 && (<>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 10 }}>What time?</div>
            <div style={{ display: "flex", gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}><label style={C.label}>Start</label><input type="time" style={{ ...C.input, minHeight: 52, fontSize: 18, minWidth: 0, WebkitAppearance: "none" }} value={start} onChange={(e) => setStart(e.target.value)} /></div>
              <div style={{ flex: 1, minWidth: 0 }}><label style={C.label}>End</label><input type="time" style={{ ...C.input, minHeight: 52, fontSize: 18, minWidth: 0, WebkitAppearance: "none" }} value={end} onChange={(e) => setEnd(e.target.value)} /></div>
            </div>
          </>)}

          {step === 3 && (<>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 10 }}>Who is it for?</div>
            {Object.entries(WHO).map(([k, v]) => <button key={k} onClick={() => setWho(k)} style={{ ...opt(who === k), border: `2px solid ${WCOL[k]}`, background: who === k ? WCOL[k] : "#ffffff11", color: "#fff" }}>{v}</button>)}
          </>)}

          {step === 4 && (<>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 10 }}>Does it repeat?</div>
            <button style={opt(mode === "once")} onClick={() => pickMode("once")}>Just this one day<div style={C.muted}>{r1 ? E.dayLabel(r1) : ""}</div></button>
            <button style={opt(mode === "until")} onClick={() => pickMode("until")}>Every week until a date<div style={C.muted}>For a season or a block of weeks</div></button>
            <button style={opt(mode === "open")} onClick={() => pickMode("open")}>Every week, no end date<div style={C.muted}>Ongoing until you change it</div></button>
            {mode === "until" && (
              <div style={{ margin: "4px 0 10px" }}>
                <label style={C.label}>Last date</label>
                <input type="date" style={{ ...C.input, minHeight: 52, fontSize: 18, width: "100%", minWidth: 0, boxSizing: "border-box", WebkitAppearance: "none", textAlign: "left" }} value={r2 || ""} onChange={(e) => setR2(e.target.value || null)} />
              </div>
            )}
            {mode !== "once" && (
              <>
                <label style={C.label}>On which days?</label>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {[1, 2, 3, 4, 5, 6, 0].map((i) => { const on = days.includes(i); return <button key={i} onClick={() => setDays(on ? days.filter((x) => x !== i) : [...days, i])} style={{ ...chip(on), flex: "1 0 40px", minHeight: 46, padding: "6px 0" }}>{DAYS[i]}</button>; })}
                </div>
                <div style={{ display: "flex", gap: 8 }}><button style={{ ...ghost, flex: 1 }} onClick={() => setDays([1, 2, 3, 4, 5])}>Mon to Fri</button><button style={{ ...ghost, flex: 1 }} onClick={() => setDays([0, 1, 2, 3, 4, 5, 6])}>Every day</button></div>
              </>
            )}
          </>)}

          {step === 5 && (<>
            <div style={{ color: "#fff", fontSize: 18, fontWeight: 700, marginBottom: 10 }}>Check and save</div>
            <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 12 }}>
              <tbody>
                <tr><td style={C.td}>{calName}</td><td style={{ ...C.td, textAlign: "right", color: WCOL[who], fontWeight: 700 }}>{WHO[who]}</td></tr>
                <tr><td style={C.td}>Starts</td><td style={{ ...C.td, textAlign: "right" }}>{r1 ? E.dayLabel(r1) : ""}</td></tr>
                <tr><td style={C.td}>Time</td><td style={{ ...C.td, textAlign: "right" }}>{start} to {end}</td></tr>
                <tr><td style={C.td}>Repeats</td><td style={{ ...C.td, textAlign: "right" }}>{mode === "once" ? "No" : `${days.map((d) => DAYS[d]).join(", ")}${mode === "open" ? ", no end date" : ` until ${r2 ? shortDay(r2) : ""}`}`}</td></tr>
                <tr><td style={C.td}>Sessions</td><td style={{ ...C.td, textAlign: "right" }}>{open ? "Weekly, no end" : preview.length}</td></tr>
              </tbody>
            </table>
            <label style={C.label}>Note (optional)</label>
            <input style={{ ...C.input, minHeight: 48, fontSize: 16 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. BTEC, season block" />
          </>)}

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button style={{ ...bigGhost, flex: 1 }} onClick={() => (step === 1 ? cancelAdd() : setStep(step - 1))}>{step === 1 ? "Cancel" : "◀ Back"}</button>
            {step < 5 ? <button style={{ ...big, flex: 2 }} onClick={next}>Next</button> : <button style={{ ...big, flex: 2 }} onClick={book}>Save booking</button>}
          </div>
        </div>
      )}

      {sel && !adding && (
        <div style={C.card}>
          <h3 style={C.h}>{E.dayLabel(sel)}</h3>
          {selSessions.length === 0 && <div style={C.muted}>Nothing booked on this day.</div>}
          {selSessions.map((x, i) => {
            const isFx = String(x.id).startsWith("fx");
            const src = toArr(cal[c]).find((y2) => y2.id === x.id);
            return (
              <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderBottom: "1px solid #ffffff0f", flexWrap: "wrap" }}>
                <span style={{ width: 4, alignSelf: "stretch", borderRadius: 2, background: WCOL[x.who] }} />
                <div style={{ flex: 1, minWidth: 140 }}>
                  <div style={{ color: "#fff", fontSize: 14 }}>{WHO[x.who]} · {hm2(x.startMs)} to {hm2(x.endMs)}</div>
                  <div style={C.muted}>{x.note}{src && !src.date ? " Part of a weekly booking" : ""}{isFx ? "Home fixture" : ""}</div>
                </div>
                {canEdit && !isFx && src && (src.date ? <button style={danger} onClick={() => removeEntry(x.id)}>Delete</button> : <>
                  <button style={ghost} onClick={() => cancelDay(x)}>Cancel this day</button>
                  <button style={danger} onClick={() => removeEntry(x.id)}>Delete all</button>
                </>)}
              </div>
            );
          })}
          {selCancels.map((x) => <div key={x.id} style={{ ...C.muted, padding: "6px 0" }}>Cancelled {x.start} to {x.end} {canEdit && <button style={{ ...ghost, marginLeft: 8 }} onClick={() => removeEntry(x.id)}>Restore</button>}</div>)}
        </div>
      )}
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
      <h3 style={C.h}>Meter data</h3>
      <div style={C.muted}>{meterDays.length ? `${meterDays.length} days stored (${shortDay(meterDays[0])} to ${shortDay(meterDays[meterDays.length - 1])} ${meterDays[meterDays.length - 1].slice(0, 4)}).` : "No meter data yet."} Adding a file again is safe: overlapping half hours are overwritten.</div>
      {canEdit && <label style={{ ...bigGhost, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", marginTop: 10, boxSizing: "border-box" }}>Add usage CSV<input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files[0])} style={{ display: "none" }} /></label>}
      {rows && map && (
        <div style={{ marginTop: 12 }}>
          <div style={{ ...C.muted, color: preview && preview.days.length ? "#10b981" : "#f59e0b" }}>{preview && preview.days.length ? `Found readings starting ${shortDay(preview.days[0])} ${preview.days[0].slice(0, 4)}. ` : "Nothing readable with these settings. "}{preview && preview.bad ? `${preview.bad} rows skipped in the preview.` : ""}</div>
          <details style={{ margin: "10px 0" }}>
            <summary style={{ ...C.muted, cursor: "pointer" }}>Columns look wrong?</summary>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 8 }}>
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
          </details>
          <button style={big} disabled={busy} onClick={doImport}>{busy ? "Importing…" : "Import"}</button>
          <button style={{ ...bigGhost, marginTop: 8 }} onClick={() => { setRows(null); setMap(null); }}>Cancel</button>
        </div>
      )}
      {msg && <div style={{ ...C.muted, color: "#10b981", marginTop: 10 }}>{msg}</div>}
    </div>
  );
}

// ── Energy: calculate, review, invoice ──────────────────────────────────────
// Supplier billing cycles run from day N of one month to day N-1 of the next (Valda electricity: 11th to 10th).
function cycleFor(cycleDay, back = 0, today = new Date()) {
  const cd = Math.min(28, Math.max(1, +cycleDay || 1));
  let end = today.getDate() >= cd ? new Date(today.getFullYear(), today.getMonth(), cd - 1) : new Date(today.getFullYear(), today.getMonth() - 1, cd - 1);
  end = new Date(end.getFullYear(), end.getMonth() - back, end.getDate());
  const from = new Date(end.getFullYear(), end.getMonth() - 1, cd);
  return { from: E.dayKey(from), to: E.dayKey(end) };
}

function InvoiceView({ inv, onCsv, onPdf, onDetail, onHalf }) {
  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={C.th}>DATE</th><th style={C.th}>WHAT</th><th style={C.th}>TIME</th><th style={{ ...C.th, textAlign: "right" }}>kWh</th><th style={{ ...C.th, textAlign: "right" }}>RATE</th><th style={{ ...C.th, textAlign: "right" }}>AMOUNT</th></tr></thead>
          <tbody>
            {inv.lines.map((l, i) => <tr key={i}><td style={C.td}>{E.dayLabel(l.day)}</td><td style={C.td}>{l.label}</td><td style={C.td}>{hhmm(l.from)}–{hhmm(l.to)}</td><td style={{ ...C.td, textAlign: "right" }}>{l.kwh.toFixed(2)}</td><td style={{ ...C.td, textAlign: "right" }}>{l.rate}p</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(l.net)}</td></tr>)}
            <tr><td style={C.td} colSpan={3}>Standing charge share: {(inv.standing.pct * 100).toFixed(1)}% of {gbp(inv.standing.total)} (your share of the kWh used in the period)</td><td style={C.td} /><td style={C.td} /><td style={{ ...C.td, textAlign: "right" }}>{gbp(inv.standing.net)}</td></tr>
            {inv.levyPence > 0 && <tr><td style={{ ...C.td, color: "#8899bb" }} colSpan={6}>Rates shown include Climate Change Levy of {inv.levyPence}p per kWh.</td></tr>}
            <tr><td style={{ ...C.td, fontWeight: 700 }} colSpan={5}>Net</td><td style={{ ...C.td, textAlign: "right", fontWeight: 700 }}>{gbp(inv.net)}</td></tr>
            <tr><td style={C.td} colSpan={5}>VAT {inv.vatPct}%</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(inv.vat)}</td></tr>
            <tr><td style={{ ...C.td, fontWeight: 900, color: "#fff" }} colSpan={5}>TOTAL DUE</td><td style={{ ...C.td, textAlign: "right", fontWeight: 900, color: "#fff" }}>{gbp(inv.gross)}</td></tr>
          </tbody>
        </table>
      </div>
      {onPdf && <button style={{ ...primary, marginTop: 10, marginRight: 8 }} onClick={onPdf}>📄 Invoice PDF</button>}
      {onDetail && <button style={{ ...primary, marginTop: 10, marginRight: 8, background: "#1a5f9e" }} onClick={onDetail}>📋 Supporting detail PDF</button>}
      <button style={{ ...ghost, marginTop: 10 }} onClick={onCsv}>⬇ Invoice CSV</button>
      {onHalf && <button style={{ ...ghost, marginTop: 10, marginLeft: 8 }} onClick={onHalf}>⬇ Half-hourly CSV</button>}
    </div>
  );
}

const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const FROM_ADDR = "Just Football MDC Stadium<br>Wakefield Road, Pontefract WF9 5AJ";
const TO_ADDR = "Just Football MDC Stadium<br>Prince Drive, Fitzwilliam<br>West Yorkshire WF9 5FD";
const longDate = (d) => `${E.dayLabel(E.dayKey(d))}`;

// Opens a print-ready invoice in a new tab. Use the browser's Print > Save as PDF (on a phone: Share > Print or Save as PDF).
async function openInvoicePdf(inv, meta = {}) {
  // Open the tab straight away (inside the click) so pop-up blockers allow it, then fill it in.
  const w = window.open("", "_blank");
  if (!w) return alert("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
  w.document.write("<p style='font-family:Arial'>Preparing invoice…</p>");
  let head = "";
  try { head = (await import("./letterhead")).default; } catch (e) { /* print without the banner */ }
  const issued = new Date(); const due = new Date(issued.getTime() + 14 * 86400000);
  const draft = !(meta.status === "approved" || meta.status === "issued");
  const rows = inv.lines.map((l) => `<tr><td>${esc(E.dayLabel(l.day))}</td><td>${esc(l.label)}</td><td>${hhmm(l.from)}–${hhmm(l.to)}</td><td class="r">${l.kwh.toFixed(2)}</td><td class="r">${l.rate}p</td><td class="r">${gbp(l.net)}</td></tr>`).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Just Football electricity ${esc(inv.period.from)} to ${esc(inv.period.to)}</title>
<style>
 @page { size: A4; margin: 0; }
 * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
 body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; line-height: 1.45; }
 .head { width: 100%; display: block; }
 .body { padding: 6mm 16mm 14mm; }
 h1 { font-size: 24px; margin: 0; color: #0b1f4b; } h2 { font-size: 12px; margin: 16px 0 5px; text-transform: uppercase; letter-spacing: .6px; color: #0b1f4b; }
 .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
 .tag { display: inline-block; padding: 2px 8px; border: 1px solid #b45309; color: #b45309; font-weight: bold; border-radius: 3px; margin-bottom: 4px; }
 table { width: 100%; border-collapse: collapse; margin-top: 6px; } th { text-align: left; font-size: 11px; border-bottom: 1px solid #999; padding: 5px 6px; background: #eef4fb; }
 td { padding: 4px 6px; border-bottom: 1px solid #e5e5e5; } .r { text-align: right; } .tot td { font-weight: bold; border-bottom: none; }
 .grand td { font-size: 14px; border-top: 2px solid #0b1f4b; } .muted { color: #555; font-size: 11px; }
 .box { border: 1px solid #0b1f4b; border-radius: 4px; padding: 8px 12px; margin-top: 6px; } .ref { font-size: 14px; font-weight: bold; color: #0b1f4b; }
 tr { page-break-inside: avoid; }
</style></head><body>
${head ? `<img class="head" id="hd" src="${head}" alt="Hemsworth Miners Welfare FC">` : ""}
<div class="body">
<div class="row"><div><h1>INVOICE</h1><div><b>Hemsworth Miners Welfare Football Club CIC</b></div><div class="muted">${FROM_ADDR}<br>VAT registration number: 893120624</div></div>
<div style="text-align:right">${draft ? '<div class="tag">DRAFT, NOT YET APPROVED</div>' : ""}<div>Invoice date: ${longDate(issued)}</div><div>Payment due: ${longDate(due)}</div><div><b>Invoice number: ${meta.number ? esc(meta.number) : "given when approved"}</b></div></div></div>
<h2>Invoice to</h2><div><b>Just Football</b></div><div class="muted">${TO_ADDR}</div>
<h2>For</h2><div>Electricity used at the clubhouse and grounds, ${esc(E.dayLabel(inv.period.from))} to ${esc(E.dayLabel(inv.period.to))}</div>
<h2>Charges</h2>
<table><thead><tr><th>Date</th><th>What</th><th>Time</th><th class="r">kWh</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${rows}
<tr><td colspan="5">Share of the standing charge: ${(inv.standing.pct * 100).toFixed(1)}% of ${gbp(inv.standing.total)} (your share of the electricity used in the period)</td><td class="r">${gbp(inv.standing.net)}</td></tr>
<tr class="tot"><td colspan="5">Net</td><td class="r">${gbp(inv.net)}</td></tr>
<tr><td colspan="5">VAT ${inv.vatPct}%</td><td class="r">${gbp(inv.vat)}</td></tr>
<tr class="tot grand"><td colspan="5">Total due</td><td class="r">${gbp(inv.gross)}</td></tr></tbody></table>
<h2>How this was worked out</h2>
<div class="muted">Usage comes from the half-hourly electricity meter. A fixed always-on load (cameras, cellar cooling, fridges and standby) is taken off every half hour and is not charged to Just Football. What remains is charged to the party booked on the floodlight or building calendar for that time, at the unit rates on the CIC's supplier contract${inv.levyPence ? ` including Climate Change Levy of ${inv.levyPence}p per kWh` : ""}. ${inv.kwh.toFixed(1)} kWh are charged to Just Football${inv.siteKwh ? `, out of ${inv.siteKwh.toFixed(1)} kWh used on the whole site in the period` : ""}.</div>
<h2>How to pay</h2>
<div class="box">
 <div>Please pay within 14 days of the invoice date by bank transfer to:</div>
 <div style="margin-top:4px"><b>Account name:</b> HEMSWORTH MINERS WELFARE FOOTBALL CLUB CIC<br><b>Sort code:</b> 40-35-34 &nbsp;&nbsp; <b>Account number:</b> 44385608</div>
 <div class="ref" style="margin-top:6px">Payment reference: JF-Utilities-Usage</div>
</div>
<div class="muted" style="margin-top:8px">Please raise any queries within 7 days of receiving this invoice.${meta.approvalNote ? ` Approved: ${esc(meta.approvalNote)}.` : ""}</div>
</div></body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
  // Print once the letterhead has loaded (or after 2.5 seconds regardless).
  let printed = false;
  const go = () => { if (printed) return; printed = true; try { w.focus(); w.print(); } catch (e) { /* user can print manually */ } };
  const img = w.document.getElementById("hd");
  if (img) { if (img.complete) setTimeout(go, 200); else { img.onload = go; img.onerror = go; } }
  setTimeout(go, 2500);
}

// The easy-to-read "how we got this invoice" form, saved with the invoice so it never changes.
async function openDetailPdf(inv, w2, meta = {}) {
  const win = window.open("", "_blank");
  if (!win) return alert("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
  win.document.write("<p style='font-family:Arial'>Preparing detail…</p>");
  let head = "";
  try { head = (await import("./letterhead")).default; } catch (e) { /* print without the banner */ }
  if (!w2) { win.document.body.innerHTML = "<p style='font-family:Arial'>This invoice was saved before the detail form existed. Recalculate and save it again to get one.</p>"; return; }
  const k = w2.kwh; const pc = (n) => (k.site ? ((n / k.site) * 100).toFixed(1) : "0.0") + "%";
  const baseRows = Object.entries(w2.baseline).map(([m, v]) => `<tr><td>${esc(m === "all" ? "Whole period" : m)}</td><td class="r">${(+v).toFixed(2)} kWh</td><td class="r">${(+v * 2).toFixed(2)} kW</td></tr>`).join("");
  const loadRows = ["p1", "p2"].filter((p) => w2.loads && w2.loads[p]).map((p) => `<tr><td>${p === "p1" ? "Pitch One" : "Pitch Two"} floodlights</td><td class="r">${w2.loads[p].toFixed(2)} kWh</td><td class="r">${(w2.loads[p] * 2).toFixed(1)} kW</td><td>${w2.measured && w2.measured[p] ? `measured from ${w2.measured[p].sessions} training sessions` : "entered by hand"}</td></tr>`).join("");
  const rateRows = w2.rates.map((r) => `<tr><td>${esc(r.start)} to ${esc(r.end)}</td><td class="r">${r.pence}p</td><td class="r">${(r.pence + w2.levyPence).toFixed(3)}p</td></tr>`).join("");
  const stRows = w2.standing.segments.map((sg) => `<tr><td>${esc(E.dayLabel(sg.from))} to ${esc(E.dayLabel(sg.to))}</td><td class="r">${sg.days} days</td><td class="r">${sg.pence}p a day</td><td class="r">${gbp(sg.amount)}</td></tr>`).join("");
  const lineRows = inv.lines.map((l) => `<tr><td>${esc(E.dayLabel(l.day))}</td><td>${esc(l.label)}<br><span class="muted">${hhmm(l.from)}–${hhmm(l.to)}</span></td><td class="r">${l.meterKwh != null ? l.meterKwh.toFixed(1) : ""}</td><td class="r">${l.alwaysOnKwh != null ? l.alwaysOnKwh.toFixed(1) : ""}</td><td class="r"><b>${l.kwh.toFixed(1)}</b></td><td class="r">${gbp(l.net)}</td></tr>`).join("");
  const reviewed = (w2.flags || []).filter((f) => f.assigned || f.note);
  const revRows = reviewed.map((f) => `<tr><td>${esc(E.dayLabel(f.day))}<br><span class="muted">${hhmm(f.startMs)}–${hhmm(f.endMs)}</span></td><td>${f.type === "unbooked" ? "Meter rise with no booking" : f.type === "nomatch" ? "Booked, no rise on the meter" : "Overlapping bookings"}</td><td>${f.assigned ? esc(WHO[f.assigned]) : "Not assigned"}</td><td>${esc(f.note || "")}</td></tr>`).join("");
  const st = w2.standing;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Electricity invoice detail ${esc(inv.period.from)} to ${esc(inv.period.to)}</title>
<style>
 @page { size: A4; margin: 0; }
 * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
 body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12.5px; line-height: 1.5; }
 .head { width: 100%; display: block; } .body { padding: 6mm 16mm 14mm; }
 h1 { font-size: 22px; margin: 0 0 2px; color: #0b1f4b; } h2 { font-size: 14px; margin: 22px 0 6px; color: #0b1f4b; border-bottom: 2px solid #1a5f9e; padding-bottom: 3px; }
 table { width: 100%; border-collapse: collapse; margin: 6px 0; } th { text-align: left; font-size: 11px; background: #eef4fb; border-bottom: 1px solid #999; padding: 5px 6px; }
 td { padding: 5px 6px; border-bottom: 1px solid #e5e5e5; vertical-align: top; } .r { text-align: right; } .muted { color: #555; font-size: 11px; }
 .sum { background: #eef4fb; border: 1px solid #1a5f9e; border-radius: 6px; padding: 10px 14px; margin-top: 10px; font-size: 13.5px; }
 .big { font-size: 18px; font-weight: bold; color: #0b1f4b; } .tot td { font-weight: bold; border-top: 2px solid #0b1f4b; border-bottom: none; }
 .calc { background: #fafafa; border-left: 4px solid #1a5f9e; padding: 6px 12px; margin: 8px 0; } tr { page-break-inside: avoid; } h2 { page-break-after: avoid; }
</style></head><body>
${head ? `<img class="head" id="hd" src="${head}" alt="">` : ""}
<div class="body">
<h1>How your electricity invoice was worked out</h1>
<div class="muted">Supporting detail for ${meta.number ? "invoice " + esc(meta.number) : "the draft invoice"} · Just Football · ${esc(E.dayLabel(inv.period.from))} to ${esc(E.dayLabel(inv.period.to))}</div>
<div class="sum"><div class="big">${gbp(inv.gross)} including VAT</div>
 Just Football's share is <b>${k.jf.toFixed(1)} kWh</b> of the <b>${k.site.toFixed(1)} kWh</b> used on the whole site (${pc(k.jf)}). That is ${gbp(inv.usageNet)} of electricity plus ${gbp(inv.standing.net)} towards the standing charge, plus VAT.</div>

<h2>1. Where the figures come from</h2>
<div>The site has one electricity meter, which records usage every half hour. We cannot see inside it, so we use the booking calendars to decide <b>who</b> was using the site, and the meter to decide <b>how much</b> was used. The calendars are agreed in advance and every booking can be checked.</div>

<h2>2. Who used what</h2>
<table><thead><tr><th>Group</th><th class="r">kWh</th><th class="r">Share</th><th>Who pays</th></tr></thead><tbody>
<tr><td>Always-on equipment</td><td class="r">${k.alwaysOn.toFixed(1)}</td><td class="r">${pc(k.alwaysOn)}</td><td>HMWFC CIC</td></tr>
<tr><td>HMWFC CIC (bar, clubhouse, other use)</td><td class="r">${k.cicOther.toFixed(1)}</td><td class="r">${pc(k.cicOther)}</td><td>HMWFC CIC</td></tr>
<tr><td>Hemsworth (training and matches)</td><td class="r">${k.hmw.toFixed(1)}</td><td class="r">${pc(k.hmw)}</td><td>HMWFC CIC (not invoiced)</td></tr>
<tr><td><b>Just Football</b></td><td class="r"><b>${k.jf.toFixed(1)}</b></td><td class="r"><b>${pc(k.jf)}</b></td><td><b>Just Football</b></td></tr>
<tr class="tot"><td>Whole site</td><td class="r">${k.site.toFixed(1)}</td><td class="r">100%</td><td></td></tr></tbody></table>

<h2>3. The always-on load, which Just Football does not pay for</h2>
<div>Some equipment runs all day and night whoever is using the site: cameras, cellar cooling, fridges and standby. We estimate it from the quietest overnight meter readings and take it off <b>every</b> half hour before charging anyone.</div>
<table><thead><tr><th>Month</th><th class="r">Per half hour</th><th class="r">As power</th></tr></thead><tbody>${baseRows}</tbody></table>

<h2>4. The floodlights</h2>
<div>Each set of floodlights uses a steady amount of electricity when switched on. We measured it on nights when only that pitch was in use, for example Hemsworth training. When a floodlight is booked and the meter shows a rise, that amount is charged to whoever is booked. We never charge more than the meter shows.</div>
<table><thead><tr><th>Floodlights</th><th class="r">Per half hour</th><th class="r">As power</th><th>How we know</th></tr></thead><tbody>${loadRows}</tbody></table>

<h2>5. Prices</h2>
<table><thead><tr><th>Time of day</th><th class="r">Unit rate</th><th class="r">With Climate Change Levy</th></tr></thead><tbody>${rateRows}</tbody></table>
<div class="muted">These are the CIC's supplier contract rates. Climate Change Levy is ${w2.levyPence}p per kWh. VAT is ${w2.vatPct}%.</div>

<h2>6. The standing charge, step by step</h2>
<div>The standing charge is a fixed daily fee from the supplier that does not change with usage. Just Football pays the same share of it as its share of the electricity used on the site.</div>
<table><thead><tr><th>Period</th><th class="r">Days</th><th class="r">Daily charge</th><th class="r">Amount</th></tr></thead><tbody>${stRows}
<tr class="tot"><td colspan="3">Standing charge for the whole period</td><td class="r">${gbp(st.total)}</td></tr></tbody></table>
<div class="calc"><b>Step 1.</b> Just Football's share = ${st.jfKwh.toFixed(1)} kWh ÷ ${st.siteKwh.toFixed(1)} kWh = <b>${(st.pct * 100).toFixed(1)}%</b><br>
<b>Step 2.</b> ${gbp(st.total)} × ${(st.pct * 100).toFixed(1)}% = <b>${gbp(st.net)}</b> (before VAT)</div>

<h2>7. Day by day</h2>
<div class="muted">"Whole site" is everything the meter recorded in those half hours. "Always-on" is taken off first. "Charged" is the part billed to Just Football.</div>
<table><thead><tr><th>Date</th><th>What</th><th class="r">Whole site kWh</th><th class="r">Always-on kWh</th><th class="r">Charged kWh</th><th class="r">Amount</th></tr></thead><tbody>${lineRows}
<tr class="tot"><td colspan="5">Electricity used</td><td class="r">${gbp(inv.usageNet)}</td></tr>
<tr><td colspan="5">Share of standing charge (section 6)</td><td class="r">${gbp(inv.standing.net)}</td></tr>
<tr><td colspan="5">Net</td><td class="r">${gbp(inv.net)}</td></tr><tr><td colspan="5">VAT ${inv.vatPct}%</td><td class="r">${gbp(inv.vat)}</td></tr>
<tr class="tot"><td colspan="5">Total due</td><td class="r">${gbp(inv.gross)}</td></tr></tbody></table>

${reviewed.length ? `<h2>8. Unusual readings we checked</h2><div>These meter readings did not match a booking. We checked what was happening, for example on CCTV, and decided who should pay.</div>
<table><thead><tr><th>When</th><th>What the meter showed</th><th>Charged to</th><th>What was happening</th></tr></thead><tbody>${revRows}</tbody></table>` : ""}

<h2>${reviewed.length ? "9" : "8"}. Checking our work</h2>
<div>The half-hourly figures behind every line are available as a spreadsheet on request. If you think any line is wrong, please tell us within 7 days and we will check it against the meter.${w2.missing ? ` Note: ${w2.missing} half hours had no meter reading and were not charged.` : ""}</div>
</div></body></html>`;
  win.document.open(); win.document.write(html); win.document.close();
  let printed = false;
  const go = () => { if (printed) return; printed = true; try { win.focus(); win.print(); } catch (e) { /* manual print */ } };
  const img = win.document.getElementById("hd");
  if (img && !img.complete) { img.onload = go; img.onerror = go; } else setTimeout(go, 300);
  setTimeout(go, 2500);
}

function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = name; a.click();
}

function Energy({ db, user, role, meter, cal, fixtures, bills, settings }) {
  const canEdit = role === "admin" || role === "finance";
  const [cycleDay, setCycleDay] = useState(11);
  const [from, setFrom] = useState(cycleFor(11).from);
  const [to, setTo] = useState(cycleFor(11).to);
  const [stChanges, setStChanges] = useState([]);
  const [prefilled, setPrefilled] = useState(false);
  const [rates, setRates] = useState(DEFAULTS.rates.map((r) => ({ ...r, pence: String(r.pence) })));
  const [standing, setStanding] = useState(String(DEFAULTS.standing));
  const [vat, setVat] = useState(String(DEFAULTS.vat));
  const [levy, setLevy] = useState(String(DEFAULTS.levy));
  const [grace, setGrace] = useState("15");
  const [loadOv, setLoadOv] = useState({ p1: "", p2: "" });
  const [baseOv, setBaseOv] = useState("");
  const [reason, setReason] = useState("");
  const [assignments, setAssignments] = useState({}); // review decisions: flag key -> "jf" | "hmw" | "cic"
  const [notes, setNotes] = useState({}); // what was happening, per review item (shown on the invoice line)
  const [res, setRes] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [supplierBill] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [showOther, setShowOther] = useState(false);
  const [ri, setRi] = useState(0);
  const [skipRest, setSkipRest] = useState(false);

  // Prefill from the saved defaults (once)
  useEffect(() => {
    if (prefilled || !settings) return;
    setPrefilled(true);
    if (settings.cycleDay) { setCycleDay(settings.cycleDay); const c = cycleFor(settings.cycleDay); setFrom(c.from); setTo(c.to); }
    if (settings.standing != null) setStanding(String(settings.standing));
    if (settings.vat != null) setVat(String(settings.vat));
    if (settings.levy != null) setLevy(String(settings.levy));
    if (settings.grace != null) setGrace(String(settings.grace));
    if (settings.rates && settings.rates.length) setRates(toArr(settings.rates).map((r) => (r.start === "00:30" && r.end === "07:30" ? { start: "00:00", end: "07:00", pence: String(r.pence) } : r.start === "07:30" && r.end === "24:00" ? { start: "07:00", end: "24:00", pence: String(r.pence) } : { start: r.start, end: r.end, pence: String(r.pence) }))); // supplier night hours are 00:00 to 07:00
    if (settings.standingChanges) setStChanges(toArr(settings.standingChanges).map((c) => ({ from: c.from, pence: String(c.pence) })));
  }, [settings, prefilled]);
  const saveDefaults = async () => {
    await set(ref(db, "cic/settings/energy"), { cycleDay: +cycleDay || 11, standing: +standing || 0, vat: +vat || 0, levy: +levy || 0, grace: +grace || 0, rates: rates.map((r) => ({ start: r.start, end: r.end, pence: +r.pence || 0 })), standingChanges: stChanges.filter((c) => c.from).map((c) => ({ from: c.from, pence: +c.pence || 0 })), savedBy: user.email, savedAt: Date.now() });
    alert("Settings saved.");
  };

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
    standingPencePerDay: +standing || 0, standingChanges: stChanges.filter((c) => c.from).map((c) => ({ from: c.from, pence: +c.pence || 0 })), vatPct: +vat || 0, levyPence: +levy || 0, assignments, notes,
  });

  const calc = () => {
    const days = E.listDays(from, to);
    if (!days.some((k) => meter[k])) return alert("No meter data for that period.");
    const noPrice = !rates.some((r) => +r.pence > 0);
    if (noPrice && !res && !window.confirm("No unit rate entered. Calculate usage in kWh only? You can add the rates later and press Calculate again to produce the invoice.")) return;
    if (baseUsed == null && !periodMonths.every((m) => baseMap[m] != null)) return alert("Not enough overnight readings to estimate the always-on load. Enter it manually.");
    const p = params();
    if (!p.loads.p1 && !p.loads.p2) return alert("Floodlight loads could not be measured from clean sessions. Enter them manually or add Hemsworth training sessions to the calendars.");
    const r = E.allocate(meterWithKeys(meter), fullCal, p);
    const invc = E.buildInvoice(r, p, "jf");
    setRes({ r, p, noPrice, inv: invc, work: E.buildWorkings(r, p, invc, { measured }) });
  };
  const meterWithKeys = (m) => { const o = {}; for (const k of Object.keys(m)) o[k] = m[k]; return o; };

  useEffect(() => { if (res) calc(); /* recalc when review decisions change */ }, [assignments, notes]); // eslint-disable-line

  const log = (action, detail) => push(ref(db, "cic/audit"), { at: Date.now(), by: user.email, action, detail });
  const saveDraft = async () => {
    const id = openId || uid();
    await set(ref(db, `cic/bills/${id}`), {
      id, type: "electricity", status: "draft", period: { from, to }, createdBy: user.email, updatedAt: Date.now(),
      params: { ...res.p, base: baseUsed != null ? baseUsed : res.p.base },
      supplierBillTotal: supplierBill, overrideReason: reason, assignments, notes,
      invoice: res.inv, workings: res.work, summary: { kwh: res.r.kwh, cost: res.r.cost, standing: res.r.standing },
    });
    setOpenId(id); log("bill draft saved", { id, from, to });
  };
  const setStatus = async (b, status) => {
    const patch = { status, [`${status}At`]: Date.now(), [`${status}By`]: user.email };
    if (status === "approved") {
      const who = window.prompt("Committee approval: who approved and when? (e.g. 'Committee meeting 12 Jan 2027')"); if (!who) return; patch.approvalNote = who;
      // Next invoice number in sequence (HMWFC-0001, 0002, ...). The database hands out each number once.
      const res2 = await runTransaction(ref(db, "cic/settings/invoiceCounter"), (cur) => (typeof cur === "number" ? cur : 0) + 1);
      if (!res2.committed) return alert("Could not get an invoice number. Please try again.");
      patch.number = `HMWFC-${String(res2.snapshot.val()).padStart(4, "0")}`;
    }
    await update(ref(db, `cic/bills/${b.id}`), patch); log(`bill ${status}`, { id: b.id });
  };

  const needsReason = loadOv.p1 !== "" || loadOv.p2 !== "" || baseOv !== "";
  const reviewList = res ? [...res.r.flags].sort((a, b) => a.startMs - b.startMs) : [];
  const monthList = toArr(bills).sort((a, b) => (b.period?.from || "").localeCompare(a.period?.from || ""));
  const frozen = (b) => b.status === "approved" || b.status === "issued";

  const periodDays = E.listDays(from, to);
  const haveDays = periodDays.filter((k) => meter[k]).length;
  const cycleOpts = [0, 1, 2, 3, 4, 5].map((bk) => cycleFor(cycleDay, bk));
  const optVal = cycleOpts.some((c) => c.from === from && c.to === to) ? `${from}|${to}` : "custom";
  const cur = reviewList[ri];
  const onPick = (f, who, note) => {
    setNotes((n) => ({ ...n, [f.key]: note }));
    setAssignments((a) => ({ ...a, [f.key]: who }));
    setRi((i) => i + 1);
  };
  const onSkip = (f, note) => { setNotes((n) => ({ ...n, [f.key]: note })); setRi((i) => i + 1); };
  const startCalc = () => { setAssignments({}); setNotes({}); setOpenId(null); setRi(0); setSkipRest(false); setTimeout(calc, 0); };
  const reviewing = res && !res.noPrice && ri < reviewList.length && !skipRest;
  const inv = res && res.inv;

  return (
    <div style={wrap}>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 12 }}>
        <h2 style={{ ...C.h, fontSize: 24, margin: 0, flex: 1 }}>Energy</h2>
        {canEdit && <button aria-label="Settings" onClick={() => setShowSettings((v) => !v)} style={{ ...ghost, minHeight: 44, minWidth: 44, fontSize: 18, borderRadius: 12 }}>⚙</button>}
      </div>

      {showSettings && canEdit && (
        <div style={C.card}>
          <h3 style={C.h}>Supplier settings</h3>
          <div style={C.muted}>Set once from the Valda contract and saved. You only need to change these if the supplier or tariff changes. Old invoices keep the rates they were made with.</div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
            <Field label="Cycle starts on day"><input style={C.input} inputMode="numeric" value={cycleDay} onChange={(e) => setCycleDay(e.target.value)} /></Field>
            <Field label="Standing charge (p/day)"><input style={C.input} inputMode="decimal" value={standing} onChange={(e) => setStanding(e.target.value)} /></Field>
            <Field label="Levy (p/kWh)"><input style={C.input} inputMode="decimal" value={levy} onChange={(e) => setLevy(e.target.value)} /></Field>
            <Field label="VAT %"><input style={C.input} inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} /></Field>
            <Field label="Grace (minutes)"><input style={C.input} inputMode="numeric" value={grace} onChange={(e) => setGrace(e.target.value)} /></Field>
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
          <label style={{ ...C.label, marginTop: 14 }}>Standing charge changes part way through the period (optional)</label>
          {stChanges.map((c, i) => (
            <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, alignItems: "center" }}>
              <span style={C.muted}>From</span><input type="date" style={{ ...C.input, width: 150 }} value={c.from} onChange={(e) => setStChanges(stChanges.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
              <input style={{ ...C.input, width: 110 }} inputMode="decimal" placeholder="p/day" value={c.pence} onChange={(e) => setStChanges(stChanges.map((x, j) => (j === i ? { ...x, pence: e.target.value } : x)))} />
              <button style={danger} onClick={() => setStChanges(stChanges.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button style={ghost} onClick={() => setStChanges([...stChanges, { from: "", pence: "" }])}>+ Add a standing charge change</button>
          <div style={{ marginTop: 14 }}><button style={ghost} onClick={saveDefaults}>💾 Remember cycle, rates and VAT as defaults</button></div>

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
          
          <button style={{ ...bigGhost, marginTop: 14 }} onClick={() => setShowSettings(false)}>Close settings</button>
        </div>
      )}

      {!res && (
        <>
          <div style={C.card}>
            <h3 style={C.h}>Billing period</h3>
            <select style={{ ...C.input, minHeight: 48, fontSize: 16 }} value={optVal} onChange={(e) => { if (e.target.value === "custom") { setShowOther(true); return; } const [f2, t2] = e.target.value.split("|"); setFrom(f2); setTo(t2); }}>
              {cycleOpts.map((c) => <option key={c.from} value={`${c.from}|${c.to}`}>{shortRange(c.from, c.to)}{c === cycleOpts[0] ? " (latest)" : ""}</option>)}
              <option value="custom">Other dates…</option>
            </select>
            {(showOther || optVal === "custom") && (
              <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
                <Field label="From"><input type="date" style={{ ...C.input, minHeight: 44 }} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
                <Field label="To"><input type="date" style={{ ...C.input, minHeight: 44 }} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
              </div>
            )}
            <div style={{ ...C.muted, marginTop: 10, color: haveDays === periodDays.length && haveDays > 0 ? "#10b981" : "#f59e0b" }}>
              {haveDays === periodDays.length && haveDays > 0 ? `✓ Meter data covers all ${haveDays} days.` : `Meter data covers ${haveDays} of ${periodDays.length} days. Add a usage CSV below.`}
            </div>
          </div>
          <MeterImport db={db} meterDays={meterDays} canEdit={canEdit} user={user} />
          {canEdit && <button style={big} onClick={startCalc}>Calculate</button>}
        </>
      )}

      {reviewing && cur && (
        <ReviewCard key={cur.key} f={cur} i={ri} n={reviewList.length} note0={notes[cur.key]} assigned={assignments[cur.key]} canEdit={canEdit}
          onPick={(w, note) => onPick(cur, w, note)} onSkip={(note) => onSkip(cur, note)} onBack={() => setRi((i) => Math.max(0, i - 1))} onSkipAll={() => setSkipRest(true)} />
      )}

      {res && !reviewing && (
        <div style={C.card}>
          <button style={{ ...ghost, marginBottom: 12 }} onClick={() => { setRes(null); setOpenId(null); }}>◀ Change period</button>
          {res.noPrice ? <div style={{ ...C.muted, color: "#f59e0b" }}>No unit rate is set, so there is no invoice. Open the gear and enter the rates.</div> : (
            <>
              <div style={C.muted}>Just Football · {shortRange(res.r.params.from, res.r.params.to)}</div>
              <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 44, fontWeight: 900, color: "#fff", lineHeight: 1.1, margin: "4px 0" }}>{gbp(inv.gross)}</div>
              <div style={C.muted}>including VAT · {kwhf(res.r.kwh.jf)} kWh of {kwhf(res.r.kwh.total)} kWh on site</div>
              <table style={{ width: "100%", borderCollapse: "collapse", margin: "12px 0" }}>
                <tbody>
                  <tr><td style={C.td}>Electricity used</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(inv.usageNet)}</td></tr>
                  <tr><td style={C.td}>Standing charge share ({(inv.standing.pct * 100).toFixed(1)}%)</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(inv.standing.net)}</td></tr>
                  <tr><td style={C.td}>VAT {inv.vatPct}%</td><td style={{ ...C.td, textAlign: "right" }}>{gbp(inv.vat)}</td></tr>
                </tbody>
              </table>
              {res.r.missing > 0 && <div style={{ ...C.muted, color: "#f59e0b", marginBottom: 10 }}>⚠ {res.r.missing} half hours have no meter reading and are not included.</div>}
              {canEdit && <button style={big} onClick={saveDraft}>{openId ? "✓ Saved. Save again" : "Save draft"}</button>}
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button style={{ ...bigGhost, fontSize: 14 }} onClick={() => openInvoicePdf(inv, { status: "draft", id: openId })}>Invoice PDF</button>
                <button style={{ ...bigGhost, fontSize: 14 }} onClick={() => openDetailPdf(inv, res.work, { status: "draft" })}>Detail PDF</button>
              </div>
              <button style={{ ...bigGhost, marginTop: 8, fontSize: 14 }} onClick={() => download(`JF-half-hourly-${from}-to-${to}.csv`, E.halfHourCsv(res.work))}>Half-hourly CSV</button>
              {reviewList.length > 0 && <button style={{ ...ghost, marginTop: 10 }} onClick={() => { setRi(0); setSkipRest(false); }}>Review the {reviewList.length} flagged items again</button>}
              <details style={{ marginTop: 12 }}>
                <summary style={{ ...C.muted, cursor: "pointer" }}>See every invoice line</summary>
                <InvoiceView inv={inv} onPdf={null} onCsv={() => download(`JF-electricity-${from}-to-${to}.csv`, E.invoiceCsv(inv))} />
              </details>
            </>
          )}
        </div>
      )}

      <details style={{ ...C.card, marginTop: 4 }}>
        <summary style={{ ...C.h, cursor: "pointer", margin: 0 }}>Saved invoices ({monthList.length})</summary>
        <div style={{ marginTop: 10 }}>
{monthList.length === 0 && <div style={C.muted}>None yet.</div>}
        {monthList.map((b) => (
          <details key={b.id} style={{ borderBottom: "1px solid #ffffff0f", padding: "8px 0" }}>
            <summary style={{ cursor: "pointer", color: "#fff", fontSize: 14 }}>
              {b.number ? b.number + " · " : ""}{b.period?.from} to {b.period?.to} · {gbp(b.invoice?.gross)} · <span style={{ color: b.status === "issued" ? "#10b981" : b.status === "approved" ? "#347ebf" : "#f59e0b" }}>{String(b.status).toUpperCase()}</span>
            </summary>
            <div style={{ marginTop: 10 }}>
              {b.approvalNote && <div style={C.muted}>Approved by {b.approvedBy}: {b.approvalNote}</div>}
              {b.overrideReason && <div style={C.muted}>Override reason: {b.overrideReason}</div>}
              {b.invoice && <InvoiceView inv={b.invoice} onDetail={() => openDetailPdf(b.invoice, b.workings, { status: b.status, number: b.number })} onHalf={b.workings ? () => download(`JF-half-hourly-${b.period.from}-to-${b.period.to}.csv`, E.halfHourCsv(b.workings)) : null} onPdf={() => openInvoicePdf(b.invoice, { status: b.status, id: b.id, number: b.number, approvalNote: b.approvalNote })} onCsv={() => download(`JF-electricity-${b.period.from}-to-${b.period.to}.csv`, E.invoiceCsv(b.invoice))} />}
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
      </details>
    </div>
  );
}

function ReviewCard({ f, i, n, note0, assigned, canEdit, onPick, onSkip, onBack, onSkipAll }) {
  const [note, setNote] = useState(note0 || "");
  const [pick, setPick] = useState(assigned || null);
  const title = f.type === "unbooked" ? "Meter rise, no booking" : f.type === "nomatch" ? "Booked, no rise on the meter" : "Overlapping bookings";
  const dflt = pick ? `Selected: ${WHO[pick]}` : f.type === "unbooked" ? "If skipped: charged to the CIC" : f.type === "nomatch" ? "If skipped: held, not charged" : "If skipped: split equally";
  return (
    <div style={C.card}>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 8 }}>
        <h3 style={{ ...C.h, margin: 0, flex: 1 }}>Review</h3>
        <span style={{ ...C.muted, background: "#ffffff11", borderRadius: 99, padding: "3px 10px" }}>{i + 1} of {n}</span>
      </div>
      <div style={{ border: "1px solid #ffffff14", borderRadius: 12, padding: 14 }}>
        <div style={{ color: "#fff", fontWeight: 700, fontSize: 16 }}>{title}</div>
        <div style={C.muted}>{E.dayLabel(f.day)} · {hhmm(f.startMs)} to {hhmm(f.endMs)}{f.pitch ? ` · ${f.pitch === "p1" ? "Pitch One" : "Pitch Two"}` : ""}{f.kwh ? ` · ${f.kwh.toFixed(1)} kWh above always-on` : ""}</div>
        {f.note && <div style={{ ...C.muted, marginTop: 4 }}>{f.note}</div>}
        <div style={{ ...C.muted, color: pick ? WCOL[pick] : "#f59e0b", marginTop: 6 }}>{dflt}</div>
        <input style={{ ...C.input, minHeight: 46, fontSize: 16, marginTop: 12 }} placeholder="What was happening? (e.g. seen on CCTV)" value={note} onChange={(e) => setNote(e.target.value)} />
        {canEdit && (
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            {Object.entries(WHO).map(([k, v]) => <button key={k} onClick={() => setPick(pick === k ? null : k)} style={{ ...ghost, flex: 1, minHeight: 52, fontSize: 14, borderRadius: 12, background: pick === k ? WCOL[k] : "#ffffff11", color: pick === k ? "#fff" : "#dde6f5", border: `2px solid ${WCOL[k]}` }}>{k === "jf" ? "Just Football" : k === "hmw" ? "Hemsworth" : "CIC"}</button>)}
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button style={{ ...bigGhost, fontSize: 14 }} onClick={onBack} aria-label="Previous item">◀ Back</button>
        <button style={{ ...big, fontSize: 15 }} onClick={() => (pick ? onPick(pick, note.trim()) : onSkip(note.trim()))}>{pick ? "Next" : "Skip"}</button>
      </div>
      <button style={{ ...ghost, marginTop: 10 }} onClick={onSkipAll}>Skip the rest and see the invoice</button>
    </div>
  );
}

// ── Compliance checks ────────────────────────────────────────────────────────
// Suggested starting list. Remove anything the building does not have, and confirm intervals with your fire risk assessor.
const FREQ = { weekly: { label: "Weekly", days: 7, soon: 2 }, monthly: { label: "Monthly", months: 1, soon: 7 }, annual: { label: "Yearly", months: 12, soon: 30 }, biennial: { label: "Every 2 years", months: 24, soon: 45 }, fiveyear: { label: "Every 5 years", months: 60, soon: 90 } };
const FREQ_ORDER = ["weekly", "monthly", "annual", "biennial", "fiveyear"];
const CHECK_SEED = [
  ["Fire", "weekly", "Fire alarm test", "Test one call point (a different one each week). Check the panel shows no faults."],
  ["Fire", "weekly", "Fire exits, doors and extinguishers walk-round", "Exits clear and unlocked, fire doors close fully, exit signs lit, extinguishers in place."],
  ["Water", "weekly", "Legionella: run little-used taps and showers", "Run each for a couple of minutes and record it."],
  ["Fire", "monthly", "Emergency lighting test", "Short flash test. Note any light that fails."],
  ["Fire", "monthly", "Extinguisher visual check", "Pins and seals intact, gauges in the green, service tags in date."],
  ["Bar and licensing", "monthly", "Cellar gas (CO2) check", "CO2 detector working, bottles secured, no leaks on pipework."],
  ["Building and insurance", "monthly", "First aid kits and accident book", "Kits stocked and in date. Accident book accessible."],
  ["Fire", "annual", "Fire alarm service (competent person)", "Engineer service visit and certificate."],
  ["Fire", "annual", "Emergency lighting full service", "Full-duration test by a competent person, with certificate."],
  ["Fire", "annual", "Fire extinguisher service", "Annual contractor service and tags."],
  ["Fire", "annual", "Fire risk assessment review", "Review after any change to the building or how it is used."],
  ["Fire", "annual", "Fire drill", "Practise an evacuation and record how long it took."],
  ["Electrical and gas", "annual", "Gas safety certificate (kitchen and boiler)", "Gas Safe engineer certificate for every gas appliance."],
  ["Electrical and gas", "annual", "PAT testing of portable appliances", "Suggested yearly. The risk assessment can set a different interval."],
  ["Bar and licensing", "annual", "Premises licence and DPS check", "Summary displayed, full licence on site, DPS details correct, Challenge 25 notices up, refusals and incident books in use."],
  ["Building and insurance", "annual", "Insurance renewal (public and employers' liability)", "Certificate displayed if you have employees."],
  ["Building and insurance", "annual", "Asbestos register check", "Check known materials have not deteriorated."],
  ["CIC admin", "annual", "CIC34 report and accounts to Companies House", "Filed together each financial year."],
  ["CIC admin", "annual", "Confirmation statement (Companies House)", "Check the company details are still right."],
  ["Water", "biennial", "Legionella risk assessment review", "The law sets no interval. Review it when anything changes."],
  ["Electrical and gas", "fiveyear", "Electrical installation report (EICR)", "Fixed wiring inspection. Your electrician may set a shorter interval."],
];
const addFreqDate = (k, freq) => {
  const f = FREQ[freq] || FREQ.annual; const d = E.parseDay(k);
  return f.days ? E.dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + f.days)) : E.dayKey(new Date(d.getFullYear(), d.getMonth() + f.months, d.getDate()));
};
function checkStatus(c, todayK) {
  if (!c.lastDone) return { state: "none", due: null };
  const due = addFreqDate(c.lastDone, c.freq); const f = FREQ[c.freq] || FREQ.annual;
  if (due < todayK) return { state: "overdue", due };
  const soonK = E.dayKey(new Date(E.parseDay(todayK).getTime() + f.soon * 86400000));
  return { state: due <= soonK ? "soon" : "ok", due };
}
const CHK_COL = { overdue: "#ef4444", soon: "#f59e0b", ok: "#10b981", none: "#8899bb" };
const CHK_TXT = { overdue: "Overdue", soon: "Due soon", ok: "In date", none: "No date yet" };

function Checks({ db, user, role, checks }) {
  const canEdit = role === "admin" || role === "checks";
  const [openId, setOpenId] = useState(null);
  const [doneDate, setDoneDate] = useState(E.dayKey(new Date()));
  const [note, setNote] = useState("");
  const [nName, setNName] = useState("");
  const [nFreq, setNFreq] = useState("monthly");
  const todayK = E.dayKey(new Date());
  const list = useMemo(() => Object.entries(checks || {}).map(([id, c]) => ({ ...c, id, st: checkStatus(c, todayK) })), [checks, todayK]);
  const count = (st) => list.filter((c) => c.st.state === st).length;
  const rank = { overdue: 0, soon: 1, none: 2, ok: 3 };

  const seed = async () => {
    const patch = {};
    CHECK_SEED.forEach(([group, freq, name, how]) => { const id = uid(); patch[`cic/checks/${id}`] = { group, freq, name, how, lastDone: null, createdAt: Date.now() }; });
    await update(ref(db), patch);
  };
  const open = (c) => { setOpenId(openId === c.id ? null : c.id); setDoneDate(todayK); setNote(""); };
  const markDone = async (c) => {
    if (!doneDate) return alert("Pick the date it was done.");
    if (doneDate > todayK) return alert("That date is in the future.");
    await update(ref(db, `cic/checks/${c.id}`), { lastDone: doneDate, lastBy: user.email, lastNote: note.trim() || null });
    await push(ref(db, `cic/checks/${c.id}/log`), { date: doneDate, by: user.email, note: note.trim() || null, at: Date.now() });
    setOpenId(null);
  };
  const setFreq = (c, f) => update(ref(db, `cic/checks/${c.id}`), { freq: f });
  const remove = async (c) => { if (window.confirm(`Remove "${c.name}"?`)) { await set(ref(db, `cic/checks/${c.id}`), null); setOpenId(null); } };
  const addCheck = async () => {
    if (!nName.trim()) return alert("Give the check a name.");
    await set(ref(db, `cic/checks/${uid()}`), { group: "Other", freq: nFreq, name: nName.trim(), how: "", lastDone: null, createdAt: Date.now() });
    setNName("");
  };
  const fmt = (k) => `${shortDay(k)} ${k.slice(0, 4)}`;

  return (
    <div style={wrap}>
      <h2 style={{ ...C.h, fontSize: 24, margin: "0 0 12px" }}>Compliance checks</h2>
      {list.length === 0 ? (
        <div style={C.card}>
          <div style={C.muted}>No checks set up yet. Load the suggested list for a licensed clubhouse and ground, then remove anything you do not have. Every check starts with no date, so nothing shows as overdue until you enter when it was last done.</div>
          {canEdit && <button style={{ ...big, marginTop: 12 }} onClick={seed}>Load suggested checks</button>}
        </div>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            {["overdue", "soon", "none"].map((st) => <div key={st} style={{ flex: 1, background: "#191740", border: `1px solid ${CHK_COL[st]}55`, borderRadius: 12, padding: "10px 8px", textAlign: "center" }}>
              <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 28, fontWeight: 900, color: CHK_COL[st] }}>{count(st)}</div>
              <div style={{ fontSize: 11, color: "#8899bb" }}>{CHK_TXT[st]}</div>
            </div>)}
          </div>
          {FREQ_ORDER.map((f) => {
            const rows = list.filter((c) => c.freq === f).sort((a, b) => rank[a.st.state] - rank[b.st.state] || (a.name || "").localeCompare(b.name || ""));
            if (!rows.length) return null;
            return (
              <div key={f} style={C.card}>
                <h3 style={C.h}>{FREQ[f].label}</h3>
                {rows.map((c) => (
                  <div key={c.id} style={{ borderTop: "1px solid #ffffff0f" }}>
                    <div onClick={() => open(c)} style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 0", cursor: "pointer", minHeight: 48 }}>
                      <span style={{ width: 4, alignSelf: "stretch", borderRadius: 2, background: CHK_COL[c.st.state] }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ color: "#fff", fontSize: 14 }}>{c.name}</div>
                        <div style={C.muted}>{c.group}{c.lastDone ? ` · last done ${fmt(c.lastDone)}` : " · date to be added"}{c.st.due ? ` · due ${fmt(c.st.due)}` : ""}</div>
                      </div>
                      <span style={{ fontSize: 11, fontWeight: 700, color: CHK_COL[c.st.state], whiteSpace: "nowrap" }}>{CHK_TXT[c.st.state]}</span>
                    </div>
                    {openId === c.id && (
                      <div style={{ padding: "0 0 14px" }}>
                        {c.how && <div style={{ ...C.muted, marginBottom: 10 }}>{c.how}</div>}
                        {c.lastBy && <div style={{ ...C.muted, marginBottom: 10 }}>Last signed off by {c.lastBy}{c.lastNote ? `: ${c.lastNote}` : ""}</div>}
                        {canEdit && (<>
                          <label style={C.label}>Date done</label>
                          <input type="date" style={{ ...C.input, minHeight: 48, fontSize: 16, minWidth: 0, WebkitAppearance: "none" }} value={doneDate} onChange={(e) => setDoneDate(e.target.value)} />
                          <label style={{ ...C.label, marginTop: 10 }}>Note (optional)</label>
                          <input style={{ ...C.input, minHeight: 46, fontSize: 16 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. all passed, light 3 replaced" />
                          <button style={{ ...big, marginTop: 12 }} onClick={() => markDone(c)}>Mark as done</button>
                          {role === "admin" && <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                            <select style={{ ...C.input, flex: 1, minHeight: 44 }} value={c.freq} onChange={(e) => setFreq(c, e.target.value)}>{FREQ_ORDER.map((k) => <option key={k} value={k}>{FREQ[k].label}</option>)}</select>
                            <button style={danger} onClick={() => remove(c)}>Remove</button>
                          </div>}
                        </>)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
          {canEdit && (
            <div style={C.card}>
              <h3 style={C.h}>Add a check</h3>
              <input style={{ ...C.input, minHeight: 46, fontSize: 16 }} placeholder="e.g. Defibrillator check" value={nName} onChange={(e) => setNName(e.target.value)} />
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <select style={{ ...C.input, flex: 1, minHeight: 46 }} value={nFreq} onChange={(e) => setNFreq(e.target.value)}>{FREQ_ORDER.map((k) => <option key={k} value={k}>{FREQ[k].label}</option>)}</select>
                <button style={{ ...primary, minHeight: 46 }} onClick={addCheck}>Add</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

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
  const tabs = role === "checks" ? ["Checks"] : role === "finance" ? ["Energy", "Calendars", "Checks"] : ["Energy", "Calendars", "Checks", "Access"];
  const [tab, setTab] = useState(tabs[0]);
  const [meter, setMeter] = useState({});
  const [cal, setCal] = useState({});
  const [bills, setBills] = useState({});
  const [access, setAccess] = useState({});
  const [settings, setSettings] = useState(null);
  const [checks, setChecks] = useState({});
  const canData = role === "admin" || role === "finance";
  const narrow = useNarrow();

  useEffect(() => sub(db, "cic/checks", (v) => setChecks(v || {})), [db]);
  const alertN = useMemo(() => { const k = E.dayKey(new Date()); return Object.values(checks).filter((c) => { const st = checkStatus(c, k).state; return st === "overdue" || st === "soon"; }).length; }, [checks]);

  useEffect(() => {
    if (!canData) return;
    const u = [
      sub(db, "cic/meter", (v) => { const o = {}; if (v) for (const k of Object.keys(v)) o[k] = norm48(v[k]); setMeter(o); }),
      sub(db, "cic/calendars", (v) => setCal(v || {})),
      sub(db, "cic/bills", (v) => setBills(v || {})),
      sub(db, "cic/settings/energy", (v) => setSettings(v || {})),
    ];
    if (role === "admin") u.push(sub(db, "cicAccess", (v) => setAccess(v || {})));
    return () => u.forEach((f) => f());
  }, [db, role, canData]);

  return (
    <div data-no-pull="1" style={{ position: "fixed", inset: 0, background: "#060514", zIndex: 100, display: "flex", flexDirection: "column", overscrollBehavior: "contain" }}>
      <div style={{ background: "#191740", borderBottom: "2px solid #347ebf44", padding: narrow ? "12px 14px" : "14px 24px", display: "flex", alignItems: "center", gap: 16 }}>
        <div>
          <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 18, fontWeight: 900, color: "#347ebf" }}>HMWFC CIC</div>
          <div style={{ fontSize: 11, color: "#8899bb", letterSpacing: 1 }}>{role.toUpperCase()} · {user.email}</div>
        </div>
        <button style={{ ...danger, marginLeft: "auto" }} onClick={onClose}>✕ Close</button>
      </div>
      <div style={{ background: "#191740", borderBottom: "1px solid #ffffff0f", padding: narrow ? "0 6px" : "0 24px", display: "flex", gap: 4, overflowX: "auto", flexShrink: 0 }}>
        {tabs.map((s) => <button key={s} onClick={() => setTab(s)} style={{ ...C.btn, borderRadius: 0, borderBottom: tab === s ? "2px solid #347ebf" : "2px solid transparent", color: tab === s ? "#347ebf" : "#8899bb", background: "none", padding: "12px 16px" }}>{s}{s === "Checks" && alertN > 0 ? ` (${alertN})` : ""}</button>)}
      </div>
      <div style={{ flex: 1, overflowY: "auto", overscrollBehavior: "contain", WebkitOverflowScrolling: "touch", padding: narrow ? 12 : 24, paddingBottom: 80 }}>
        {tab === "Energy" && <Energy db={db} user={user} role={role} meter={meter} cal={cal} fixtures={fixtures} bills={bills} settings={settings} />}
        {tab === "Calendars" && <Calendars db={db} cal={cal} canEdit={role === "admin"} fixtures={fixtures} user={user} />}
        {tab === "Access" && role === "admin" && <Access db={db} access={access} user={user} />}
        {tab === "Checks" && <Checks db={db} user={user} role={role} checks={checks} />}
      </div>
    </div>
  );
}
