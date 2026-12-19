import { useState, useEffect, useMemo, useRef } from "react";
import { ref, onValue, update, push, set, runTransaction } from "firebase/database";
import * as E from "./energyEngine";
import { Events, Money } from "./Money";
import Bar from "./Bar";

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
  const canEdit = role === "admin" || role === "cic";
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
    if (settings.overrides) { const o = settings.overrides; setBaseOv(o.base != null ? String(o.base) : ""); setLoadOv({ p1: o.p1 != null ? String(o.p1) : "", p2: o.p2 != null ? String(o.p2) : "" }); setReason(o.reason || ""); }
  }, [settings, prefilled]);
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
      <h2 style={{ ...C.h, fontSize: 24, margin: "0 0 12px" }}>Energy</h2>
      {needsReason && <div style={{ background: "#f59e0b18", border: "1px solid #f59e0b55", borderRadius: 10, padding: 12, marginBottom: 12, fontSize: 13, color: "#f7d9a0", lineHeight: 1.5 }}>Manual load overrides are switched on, so calculations use your typed figures instead of the measured ones. Change or clear them under Settings, Energy supplier.</div>}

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
// mode: "self" = a volunteer can do it and tick it off. "pro" = a qualified contractor must do it, so we record who and keep their certificate.
const FREQ = { weekly: { label: "Weekly", days: 7, soon: 2 }, monthly: { label: "Monthly", months: 1, soon: 7 }, annual: { label: "Yearly", months: 12, soon: 30 }, biennial: { label: "Every 2 years", months: 24, soon: 45 }, fiveyear: { label: "Every 5 years", months: 60, soon: 90 } };
const FREQ_ORDER = ["weekly", "monthly", "annual", "biennial", "fiveyear"];
const FIRE_LAW = "Required by the Regulatory Reform (Fire Safety) Order 2005, which says fire safety equipment must be kept in efficient working order.";
const CHECK_SEED = [
  ["Fire", "weekly", "Fire alarm test", "self", FIRE_LAW + " The standard for alarm systems (BS 5839-1) asks for a weekly test.",
    ["Everyone in the building was warned before the test", "A call point was tested (a different one from last week)", "The alarm was heard in every area of the building", "The control panel showed no faults", "The panel was silenced and reset afterwards"],
    ["Tell everyone in the building (and any neighbours who might hear it) that you are about to test the alarm.", "Pick a call point that was not used last week, so every one gets tested in turn. Write down which one you used in the notes.", "Operate it with the test key that comes with the call point. Only press the glass or plastic element if there is no test key.", "Check the alarm sounds and can be heard in every area, including the kitchen, cellar, toilets and changing rooms.", "Look at the control panel. It should show the call point you tested and no fault lights.", "Silence the alarm and reset the panel using the instructions on it. Make sure it returns to normal.", "Report any problem to your alarm engineer straight away."]],
  ["Fire", "weekly", "Fire exits, doors and extinguishers walk-round", "self", FIRE_LAW + " Escape routes must be kept clear and ready to use at all times.",
    ["Every fire exit opens easily and the way outside is clear", "Fire doors close fully and are not wedged open", "Exit signs are lit and undamaged", "Corridors and stairways are clear of stock, bins and furniture", "Every extinguisher is in its place"],
    ["Walk each escape route from inside the building to the final exit.", "Open every fire exit using its normal fastening (push bar or thumb turn). You should never need a key. Check the area outside is clear all the way to the assembly point.", "Check fire doors swing shut by themselves and latch. Look for wedges, damaged seals and large gaps.", "Make sure nothing is stored in corridors, on stairs or in front of exits.", "Check every exit sign is lit and not damaged.", "Check each extinguisher is on its bracket or stand and easy to reach."]],
  ["Water", "weekly", "Legionella: run little-used taps and showers", "self", "Required by the HSE guidance on Legionella (ACoP L8). Little-used taps and showers must be run regularly, and it must be recorded.",
    ["Every little-used tap and shower was run for at least two minutes", "Hot water got hot and cold water got cold", "Anything not working or looking or smelling wrong was noted"],
    ["Make a list of every tap, shower and outlet that is not used most days (changing rooms, toilets, cleaning sinks, outside taps).", "Run the hot and cold water at each one for at least two minutes.", "For showers, point the head away from you and open a window or door. Try not to breathe in the spray.", "Check that the hot water gets hot and the cold water stays cold.", "Note any outlet that is blocked, discoloured, smells, or does not run properly, and report it."]],
  ["Fire", "monthly", "Emergency lighting test", "self", FIRE_LAW + " Emergency lighting needs a short test every month, and the result must be recorded.",
    ["A short test was run on every emergency light", "Every light and exit sign came on", "Lights are undamaged and not blocked", "The test key or switch was put back so the batteries recharge"],
    ["Choose a quiet time, and tell anyone in the building what you are doing.", "Use the test key switch (or the test button on each light) to start a short test. Do not leave the lights on battery for long, because the batteries need to recharge.", "Walk round the building and check that every emergency light and exit sign stays lit.", "Look at the small indicator on each unit. Green normally means it is charging and healthy.", "Put the key switch back to normal so the batteries recharge.", "Write down any light that failed, flickered or shows a fault, and report it to your electrician."]],
  ["Fire", "monthly", "Extinguisher visual check", "self", FIRE_LAW + " Extinguishers need a regular visual check as well as the yearly service.",
    ["Each safety pin and tamper seal is intact", "Each pressure gauge (if fitted) is in the green", "There is no visible damage or corrosion", "Each service tag is in date", "Each extinguisher is in its correct place"],
    ["Check each extinguisher is in its place, with its sign visible.", "If it has a pressure gauge, the needle should be in the green.", "Check the safety pin is in place and the tamper seal is not broken.", "Look over the hose, horn and body for damage, rust or leaks.", "Check the service label shows it was serviced within the last year.", "If one is damaged, discharged or missing, do not use it. Contact your extinguisher contractor."]],
  ["Bar and licensing", "monthly", "Cellar gas (CO2) check", "self", "Required by the Health and Safety at Work Act 1974 and COSHH. The risk from CO2 gas in cellars must be controlled.",
    ["The CO2 detector is working", "Gas bottles are secured upright", "There are no leaks from regulators or pipework", "The cellar vent is clear"],
    ["Never go into the cellar alone. If the CO2 alarm is sounding, leave straight away, do not go back in, and ventilate it from outside.", "Press the test button on the CO2 detector and check the display looks normal.", "Check every gas bottle is chained or strapped upright.", "Look over the regulators, hoses and joints for damage, and listen for a hiss.", "Check the cellar vent or extraction is not blocked."]],
  ["Building and insurance", "monthly", "First aid kits and accident book", "self", "Required by the Health and Safety (First-Aid) Regulations 1981. Suitable first aid equipment must be provided.",
    ["Each first aid kit is complete and in date", "The accident book is in place and easy to reach", "Any accidents since the last check have been recorded"],
    ["Open each first aid kit and compare it with the contents list.", "Replace anything used up or out of date.", "Check the accident book is somewhere everyone can find it.", "Check that any accidents since last time have been written down. Serious injuries may need reporting under RIDDOR."]],
  ["Fire", "annual", "Fire alarm service", "pro", FIRE_LAW + " The alarm standard (BS 5839-1) expects a competent person to service the system, usually every 6 or 12 months.", [], null],
  ["Fire", "annual", "Emergency lighting full service", "pro", FIRE_LAW + " A full-duration test by a competent person is needed once a year.", [], null],
  ["Fire", "annual", "Fire extinguisher service", "pro", FIRE_LAW + " Extinguishers need an annual service to BS 5306-3 by a competent engineer.", [], null],
  ["Fire", "annual", "Fire risk assessment review", "pro", "Required by the Fire Safety Order 2005. You must have a fire risk assessment and keep it up to date. Use a competent assessor.", [], null],
  ["Fire", "annual", "Fire drill", "self", "Required by the Fire Safety Order 2005. People must know what to do in a fire, so practise the evacuation at least once a year.",
    ["Everyone reached the assembly point", "A roll call or headcount was done", "The time taken to clear the building is written in the notes", "Any problems have been noted for the fire risk assessment"],
    ["Agree a time, and choose someone to time the drill and someone to take the roll call.", "Sound the alarm.", "Everyone leaves by the nearest safe exit and goes to the assembly point.", "Check the building is empty, including the toilets, kitchen and cellar.", "Do a headcount or roll call at the assembly point.", "Note how long it took, and anything that went wrong. Then reset the alarm panel."]],
  ["Electrical and gas", "annual", "Gas safety certificate", "pro", "Required by the Gas Safety (Installation and Use) Regulations 1998, which say gas appliances must be kept in a safe condition and only worked on by a Gas Safe registered engineer. A yearly check is the normal way to show this, and insurers usually expect it.", [], null],
  ["Electrical and gas", "annual", "PAT testing of portable appliances", "pro", "Required by the Electricity at Work Regulations 1989, which say portable equipment must be kept safe. There is no fixed interval, so yearly is suggested.", [], null],
  ["Bar and licensing", "annual", "Premises licence and DPS check", "self", "Required by the Licensing Act 2003. The licence summary must be displayed, the full licence kept on site, and the DPS details must be correct.",
    ["The premises licence summary is displayed", "The full licence is kept on the premises", "The Designated Premises Supervisor (DPS) details are correct", "Challenge 25 notices are displayed", "The refusals book and incident book are in use and up to date"], null],
  ["Building and insurance", "annual", "Insurance renewal (public and employers' liability)", "pro", "Required by the Employers' Liability (Compulsory Insurance) Act 1969. If you have any employees you need at least £5 million of cover, and the certificate should be displayed.", [], null],
  ["Building and insurance", "annual", "Asbestos register check", "self", "Required by the Control of Asbestos Regulations 2012, which put a duty on you to manage asbestos in non-domestic buildings.",
    ["The asbestos register or survey is kept on site", "Known materials have been looked at and are undamaged", "Anyone doing building work has been shown the register first"], null],
  ["Companies House", "annual", "CIC34 report and accounts", "self", "Required by the Companies (Audit, Investigations and Community Enterprise) Act 2004. A CIC must file a community interest company report (CIC34) with its accounts every year.",
    ["The accounts have been prepared and approved by the directors", "The CIC34 report is completed and signed", "Both have been filed at Companies House (attach the receipt)"], null],
  ["Companies House", "annual", "Confirmation statement", "self", "Required by the Companies Act 2006. A confirmation statement must be filed at least once every 12 months.",
    ["The company details, directors and registered office have been checked", "The confirmation statement has been filed (attach the receipt)"], null],
  ["Water", "biennial", "Legionella risk assessment review", "pro", "Required by the HSE guidance on Legionella (ACoP L8). A risk assessment must be in place and reviewed regularly, and whenever something changes. Use a competent person.", [], null],
  ["Electrical and gas", "fiveyear", "Electrical installation report (EICR)", "pro", "Required by the Electricity at Work Regulations 1989, which say the fixed wiring must be kept safe. An inspection every 5 years is standard, and your electrician may advise sooner.", [], null],
];
// Names used by the first version of the list, so checks you already loaded pick up the new wording and settings.
const LEGACY = { "Fire alarm service (competent person)": "Fire alarm service", "Gas safety certificate (kitchen and boiler)": "Gas safety certificate", "CIC34 report and accounts to Companies House": "CIC34 report and accounts", "Confirmation statement (Companies House)": "Confirmation statement", "Fire alarm test (weekly)": "Fire alarm test" };
const SEED_INFO = {}; CHECK_SEED.forEach(([group, freq, name, mode, law, req, howto]) => { SEED_INFO[name] = { mode, law, req, howto: howto || [] }; });
// Suggested checks always use the latest wording. Custom checks keep what was saved on them.
const SCOPE = {
  "Fire alarm service": "Service, inspect and test the fire alarm system to BS 5839-1. The contractor should test every device over the year (a proportion at each visit), check the control panel, batteries and fault records, and update the alarm log book. They should be a competent, third-party certified fire alarm company. Visits are usually every 6 or 12 months, as set by your fire risk assessment. You need a certificate of servicing that lists any faults or recommended work.",
  "Emergency lighting full service": "Inspect and test the emergency lighting to BS 5266-1, including a full-duration battery test (normally 3 hours). Every light and exit sign must be checked and any failed lamp or battery repaired or replaced. You need a certificate of testing that lists every unit and any defects.",
  "Fire extinguisher service": "Service every extinguisher to BS 5306-3 by a competent, third-party certified engineer. Each one gets a new service tag, and any that fail are repaired or replaced. Water, foam and powder extinguishers need an extended service every 5 years, and CO2 every 10 years. You need a report listing every extinguisher, its location and the result.",
  "Fire risk assessment review": "A competent fire risk assessor reviews the full fire risk assessment of the whole premises, including the alarm, lighting, escape routes, signs, staff and event use. The assessor should hold recognised fire risk assessment accreditation and work to PAS 79. You need a written report with a clear action plan, ranked by priority.",
  "Gas safety certificate": "A Gas Safe registered engineer checks every gas appliance in the building, including the kitchen cooking equipment and the boiler. The checks cover safe operation, flues, ventilation, gas tightness and (for catering) the extraction interlock to the commercial catering standard (CP42). The boiler is serviced to the manufacturer's instructions. The engineer must be qualified for commercial catering gas work. You need a certificate listing each appliance, the result, any defects, and the engineer's Gas Safe number.",
  "PAT testing of portable appliances": "A competent person inspects and tests portable electrical appliances to the IET Code of Practice for In-Service Inspection and Testing of Electrical Equipment. Every item is visually checked and tested where needed, labelled with its result, and anything unsafe is removed from use. You need an equipment register showing each item, its result and the next test date.",
  "Insurance renewal (public and employers' liability)": "Your insurer or broker renews the cover. Employers' liability must be at least £5 million if you have any employees, from an authorised insurer. Public liability should match what the club does, including the bar, events and the pitches. You need the current certificate to display, and the policy schedule.",
  "Legionella risk assessment review": "A competent person reviews the written Legionella risk assessment for all water systems, including hot and cold supplies, showers, tanks and any little-used outlets. They work to HSE ACoP L8 and HSG274. You need a written report with a scheme of control, a system diagram, and a clear action plan for monitoring and temperature checks.",
  "Electrical installation report (EICR)": "A qualified, registered electrician inspects and tests the fixed wiring to BS 7671 and issues an Electrical Installation Condition Report. It must list any faults with the standard codes (C1, C2, C3 or FI) and a clear overall result of satisfactory or unsatisfactory. Any C1, C2 or FI items need to be fixed urgently. You need the full report with the schedule of inspections and test results.",
};
const infoOf = (c) => { const i = SEED_INFO[c.name]; return i ? { ...i, scope: SCOPE[c.name] || "" } : { mode: c.mode || "self", law: c.law || "", req: c.req || [], howto: [], scope: "" }; };
const groupOf = (c) => (c.group === "CIC admin" ? "Companies House" : c.group);

const prettyName = (email) => !email ? "" : email.split("@")[0].split(/[._-]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
const whoName = (u) => (u && (u.displayName || "").trim()) || prettyName(u && u.email);
const addFreqDate = (k, freq) => {
  const f = FREQ[freq] || FREQ.annual; const d = E.parseDay(k);
  return f.days ? E.dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + f.days)) : E.dayKey(new Date(d.getFullYear(), d.getMonth() + f.months, d.getDate()));
};
function checkStatus(c, todayK) {
  const f = FREQ[c.freq] || FREQ.annual;
  const due = c.lastDone ? (c.nextDue || addFreqDate(c.lastDone, c.freq)) : null;
  if (c.lastResult === "fail") return { state: "fail", due };
  if (!c.lastDone) return { state: "none", due: null };
  if (due < todayK) return { state: "overdue", due };
  const soonK = E.dayKey(new Date(E.parseDay(todayK).getTime() + f.soon * 86400000));
  return { state: due <= soonK ? "soon" : "ok", due };
}
const CHK_COL = { fail: "#ef4444", overdue: "#ef4444", soon: "#f59e0b", ok: "#10b981", none: "#8899bb" };
const CHK_TXT = { fail: "Action needed", overdue: "Overdue", soon: "Due soon", ok: "In date", none: "No date yet" };
const needsAction = (st) => st === "fail" || st === "overdue" || st === "soon";

async function uploadCert(file, checkId) {
  const { getStorage, ref: sRef, uploadBytes, getDownloadURL } = await import("firebase/storage");
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_");
  const path = `cic-checks/${checkId}/${Date.now()}_${safe}`;
  const r = sRef(getStorage(), path);
  await uploadBytes(r, file, { contentType: file.type || undefined });
  return { url: await getDownloadURL(r), name: file.name, path };
}

function Row({ k, children }) {
  return <div style={{ display: "flex", gap: 10, padding: "6px 0", fontSize: 13 }}><div style={{ width: 92, color: "#8899bb", flexShrink: 0 }}>{k}</div><div style={{ flex: 1, color: "#dde6f5", minWidth: 0, wordBreak: "break-word" }}>{children}</div></div>;
}
const inp = { ...C.input, minHeight: 46, fontSize: 16, minWidth: 0, WebkitAppearance: "none" };

function Checks({ db, user, role, checks }) {
  const canEdit = true; // everyone who can open Checks can sign checks off
  const isAdmin = role === "admin";
  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState(false);
  const [how, setHow] = useState(false);
  const [statusF, setStatusF] = useState(null);
  const [groupF, setGroupF] = useState(null);
  const todayK = E.dayKey(new Date());
  const blank = { date: todayK, note: "", ticks: {}, company: "", engineer: "", phone: "", certNo: "", nextDue: "", result: "pass", file: null, busy: false };
  const [f, setF] = useState(blank);
  const [nName, setNName] = useState("");
  const [nFreq, setNFreq] = useState("monthly");
  const [nMode, setNMode] = useState("self");
  const list = useMemo(() => Object.entries(checks || {}).map(([id, c]) => { const nm = LEGACY[c.name] || c.name; return { ...c, id, name: nm, st: checkStatus(c, todayK) }; }), [checks, todayK]);
  const count = (st) => list.filter((c) => c.st.state === st || (st === "overdue" && c.st.state === "fail")).length;
  const rank = { fail: 0, overdue: 0, soon: 1, none: 2, ok: 3 };
  const fmt = (k) => k ? `${shortDay(k)} ${k.slice(0, 4)}` : "";
  const set1 = (patch) => setF((x) => ({ ...x, ...patch }));

  const seed = async () => {
    const patch = {};
    CHECK_SEED.forEach(([group, freq, name, mode]) => { patch[`cic/checks/${uid()}`] = { group, freq, name, mode, lastDone: null, createdAt: Date.now() }; });
    await update(ref(db), patch);
  };
  const open = (c) => { setOpenId(openId === c.id ? null : c.id); setForm(false); setHow(false); setF(blank); };

  const submit = async (c) => {
    const info = infoOf(c); const pro = info.mode === "pro";
    if (!f.date) return alert("Pick the date it was done.");
    if (f.date > todayK) return alert("That date is in the future.");
    const fail = pro ? f.result === "fail" : false;
    if (pro) {
      if (!f.company.trim()) return alert("Enter the contractor or company who did the work.");
      if (!f.file) return alert("Attach the completed certificate or report (a photo or PDF).");
    }
    setF((x) => ({ ...x, busy: true }));
    try {
      const cert = f.file ? await uploadCert(f.file, c.id) : null;
      const by = whoName(user);
      const base = { date: f.date, by: user.email, byName: by, note: f.note.trim() || null, at: Date.now(), cert };
      const contractor = pro ? { company: f.company.trim(), engineer: f.engineer.trim() || null, phone: f.phone.trim() || null, certNo: f.certNo.trim() || null } : null;
      await push(ref(db, `cic/checks/${c.id}/log`), { ...base, contractor, result: fail ? "fail" : "pass", nextDue: f.nextDue || null });
      if (fail) await update(ref(db, `cic/checks/${c.id}`), { lastResult: "fail", failNote: f.note.trim() || null, failDate: f.date, failByName: by });
      else await update(ref(db, `cic/checks/${c.id}`), { lastDone: f.date, lastBy: user.email, lastByName: by, lastNote: base.note, lastResult: "pass", lastContractor: contractor, lastCert: cert, nextDue: f.nextDue || null, failNote: null, failDate: null, failByName: null });
      setForm(false); setF(blank);
    } catch (e) { alert("Could not save: " + (e && e.message ? e.message : e)); setF((x) => ({ ...x, busy: false })); }
  };
  const submitSelf = async (c, pass) => {
    const info = infoOf(c);
    if (!f.date) return alert("Pick the date it was done.");
    if (f.date > todayK) return alert("That date is in the future.");
    if (pass && info.req.some((_, i) => !f.ticks[i])) return alert("Tick every item to pass this check. If something is wrong, use 'Report a problem' instead.");
    if (!pass && !f.note.trim()) return alert("Say what the problem is in the notes so it can be fixed.");
    setF((x) => ({ ...x, busy: true }));
    try {
      const cert = f.file ? await uploadCert(f.file, c.id) : null;
      const by = whoName(user);
      await push(ref(db, `cic/checks/${c.id}/log`), { date: f.date, by: user.email, byName: by, note: f.note.trim() || null, at: Date.now(), cert, result: pass ? "pass" : "fail" });
      if (pass) await update(ref(db, `cic/checks/${c.id}`), { lastDone: f.date, lastBy: user.email, lastByName: by, lastNote: f.note.trim() || null, lastResult: "pass", lastCert: cert, lastContractor: null, nextDue: null, failNote: null, failDate: null, failByName: null });
      else await update(ref(db, `cic/checks/${c.id}`), { lastResult: "fail", failNote: f.note.trim(), failDate: f.date, failByName: by });
      setForm(false); setF(blank);
    } catch (e) { alert("Could not save: " + (e && e.message ? e.message : e)); setF((x) => ({ ...x, busy: false })); }
  };
  const deleteEntry = async (c, key, h) => {
    if (!window.confirm(`Delete this entry (${fmt(h.date)}, ${h.byName || prettyName(h.by)})? This cannot be undone.`)) return;
    try {
      await set(ref(db, `cic/checks/${c.id}/log/${key}`), null);
      if (h.cert && h.cert.path) { try { const { getStorage, ref: sRef, deleteObject } = await import("firebase/storage"); await deleteObject(sRef(getStorage(), h.cert.path)); } catch (e) { /* file may already be gone */ } }
      const left = Object.entries(c.log || {}).filter(([k]) => k !== key).map(([, v]) => v).sort((a, b) => (b.at || 0) - (a.at || 0));
      const lastPass = left.filter((v) => v.result !== "fail").sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.at || 0) - (a.at || 0))[0];
      const newest = left[0];
      const patch = lastPass
        ? { lastDone: lastPass.date, lastBy: lastPass.by || null, lastByName: lastPass.byName || null, lastNote: lastPass.note || null, lastContractor: lastPass.contractor || null, lastCert: lastPass.cert || null, nextDue: lastPass.nextDue || null }
        : { lastDone: null, lastBy: null, lastByName: null, lastNote: null, lastContractor: null, lastCert: null, nextDue: null };
      if (newest && newest.result === "fail" && (!lastPass || (newest.at || 0) > (lastPass.at || 0))) Object.assign(patch, { lastResult: "fail", failNote: newest.note || null, failDate: newest.date, failByName: newest.byName || null });
      else Object.assign(patch, { lastResult: lastPass ? "pass" : null, failNote: null, failDate: null, failByName: null });
      await update(ref(db, `cic/checks/${c.id}`), patch);
    } catch (e) { alert("Could not delete: " + (e && e.message ? e.message : e)); }
  };
  const setFreq = (c, fr) => update(ref(db, `cic/checks/${c.id}`), { freq: fr });
  const remove = async (c) => { if (window.confirm(`Remove "${c.name}"?`)) { await set(ref(db, `cic/checks/${c.id}`), null); setOpenId(null); } };
  const addCheck = async () => {
    if (!nName.trim()) return alert("Give the check a name.");
    await set(ref(db, `cic/checks/${uid()}`), { group: "Other", freq: nFreq, mode: nMode, name: nName.trim(), lastDone: null, createdAt: Date.now() });
    setNName("");
  };

  const Detail = ({ c }) => {
    const info = infoOf(c); const pro = info.mode === "pro";
    const lc = c.lastContractor; const cert = c.lastCert;
    const HowTo = () => info.howto.length === 0 ? null : (
      <div style={{ marginBottom: 12 }}>
        <button style={{ ...bigGhost, minHeight: 44 }} onClick={() => setHow(!how)}>{how ? "Hide instructions" : "How to do this check"}</button>
        {how && <ol style={{ margin: "10px 0 0", padding: "12px 12px 12px 32px", background: "#0d0c22", borderRadius: 10, color: "#dde6f5", fontSize: 14, lineHeight: 1.55 }}>
          {info.howto.map((t, i) => <li key={i} style={{ marginBottom: 8 }}>{t}</li>)}
        </ol>}
      </div>
    );
    const Scope = () => !info.scope ? null : (
      <div style={{ background: "#347ebf18", border: "1px solid #347ebf55", borderRadius: 10, padding: 12, marginBottom: 12 }}>
        <div style={{ ...C.label, color: "#6aa8ff" }}>What the contractor needs to do</div>
        <div style={{ color: "#dde6f5", fontSize: 13, lineHeight: 1.55 }}>{info.scope}</div>
        <button style={{ ...ghost, marginTop: 10, minHeight: 40 }} onClick={() => { const txt = `${c.name}\n\n${info.scope}`; if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => alert("Copied. You can paste it into an email or message to the contractor."), () => alert(txt)); else alert(txt); }}>Copy for the contractor</button>
      </div>
    );
    const history = Object.entries(c.log || {}).map(([k, v]) => ({ ...v, k })).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 20);
    return (
      <div style={{ padding: "0 0 14px" }}>
        <div style={{ background: "#0d0c22", borderRadius: 10, padding: "6px 12px", marginBottom: 12 }}>
          <Row k="Last done">{c.lastDone ? fmt(c.lastDone) : <span style={{ color: "#8899bb" }}>Not recorded yet</span>}</Row>
          <Row k="Done by">{c.lastDone ? (c.lastByName || prettyName(c.lastBy) || "Unknown") : "-"}</Row>
          <Row k="Notes">{c.lastNote || <span style={{ color: "#8899bb" }}>None</span>}</Row>
          {pro && c.lastDone && <>
            <Row k="Contractor">{lc ? [lc.company, lc.engineer].filter(Boolean).join(", ") : "-"}{lc && lc.phone ? ` (${lc.phone})` : ""}</Row>
            {lc && lc.certNo && <Row k="Certificate no.">{lc.certNo}</Row>}
          </>}
          {cert && <Row k="Certificate"><a href={cert.url} target="_blank" rel="noreferrer" style={{ color: "#6aa8ff" }}>{cert.name || "Open"}</a></Row>}
          {c.st.due && <Row k="Next due">{fmt(c.st.due)}</Row>}
          {c.lastResult === "fail" && <Row k="Problem"><span style={{ color: "#ef4444" }}>{c.failNote || "Reported"}</span><div style={C.muted}>{c.failByName || ""}{c.failDate ? ` · ${fmt(c.failDate)}` : ""}</div></Row>}
        </div>

        {!form && <>
          {Scope()}
          {HowTo()}
          {canEdit && <button style={big} onClick={() => { setForm(true); setF(blank); }}>{pro ? "Log contractor visit" : "Complete check"}</button>}
          {history.length > 0 && <details style={{ marginTop: 12 }}>
            <summary style={{ ...C.muted, cursor: "pointer", minHeight: 32 }}>History ({history.length})</summary>
            {history.map((h, i) => <div key={i} style={{ padding: "8px 0", borderTop: "1px solid #ffffff0f", fontSize: 13, color: "#dde6f5" }}>
              <b style={{ color: h.result === "fail" ? "#ef4444" : "#10b981" }}>{h.result === "fail" ? "Problem" : "Passed"}</b> · {fmt(h.date)} · {h.byName || prettyName(h.by)}
              {h.contractor && h.contractor.company ? ` · ${h.contractor.company}` : ""}
              {h.note ? <div style={C.muted}>{h.note}</div> : null}
              {h.cert && <a href={h.cert.url} target="_blank" rel="noreferrer" style={{ color: "#6aa8ff", fontSize: 12 }}>{h.cert.name || "Certificate"}</a>}
              {role === "admin" && <div><button style={{ ...danger, marginTop: 6, padding: "6px 12px", fontSize: 12 }} onClick={() => deleteEntry(c, h.k, h)}>Delete entry</button></div>}
            </div>)}
          </details>}
          {role === "admin" && <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <select style={{ ...C.input, flex: 1, minHeight: 44 }} value={c.freq} onChange={(e) => setFreq(c, e.target.value)}>{FREQ_ORDER.map((k) => <option key={k} value={k}>{FREQ[k].label}</option>)}</select>
            <button style={danger} onClick={() => remove(c)}>Remove</button>
          </div>}
        </>}

        {form && !pro && <div>
          <h3 style={C.h}>{c.name}</h3>
          {info.law && <div style={{ ...C.muted, marginBottom: 10 }}><b style={{ color: "#aabbcc" }}>Why it is required:</b> {info.law}</div>}
          {HowTo()}
          <label style={C.label}>To pass, confirm every item</label>
          {(info.req.length ? info.req : ["The check has been carried out as described"]).map((t, i) => (
            <label key={i} style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 10px", marginBottom: 6, background: f.ticks[i] ? "#10b98118" : "#0d0c22", border: `1px solid ${f.ticks[i] ? "#10b98166" : "#ffffff14"}`, borderRadius: 10, cursor: "pointer", minHeight: 48 }}>
              <input type="checkbox" checked={!!f.ticks[i]} onChange={(e) => set1({ ticks: { ...f.ticks, [i]: e.target.checked } })} style={{ width: 22, height: 22, flexShrink: 0, marginTop: 1 }} />
              <span style={{ color: "#dde6f5", fontSize: 14, lineHeight: 1.4 }}>{t}</span>
            </label>
          ))}
          <label style={{ ...C.label, marginTop: 12 }}>Date done</label>
          <input type="date" style={inp} value={f.date} onChange={(e) => set1({ date: e.target.value })} />
          <label style={{ ...C.label, marginTop: 12 }}>Notes (optional, but needed if reporting a problem)</label>
          <textarea style={{ ...inp, minHeight: 70, resize: "vertical" }} value={f.note} onChange={(e) => set1({ note: e.target.value })} placeholder="e.g. light 3 in the corridor replaced" />
          <label style={{ ...C.label, marginTop: 12 }}>Photo or document (optional)</label>
          <input type="file" accept="image/*,.pdf" style={{ ...C.muted, width: "100%" }} onChange={(e) => set1({ file: e.target.files && e.target.files[0] })} />
          <div style={{ ...C.muted, margin: "12px 0 8px" }}>Signing off as <b style={{ color: "#fff" }}>{whoName(user)}</b></div>
          <button style={big} disabled={f.busy} onClick={() => submitSelf(c, true)}>{f.busy ? "Saving..." : "Pass and sign off"}</button>
          <button style={{ ...danger, width: "100%", minHeight: 46, marginTop: 8, borderRadius: 12 }} disabled={f.busy} onClick={() => submitSelf(c, false)}>Report a problem</button>
          <button style={{ ...bigGhost, marginTop: 8 }} onClick={() => setForm(false)}>Cancel</button>
        </div>}

        {form && pro && <div>
          <h3 style={C.h}>{c.name}</h3>
          <div style={{ background: "#f59e0b18", border: "1px solid #f59e0b55", borderRadius: 10, padding: 12, marginBottom: 12, fontSize: 13, color: "#f7d9a0", lineHeight: 1.5 }}>
            This must be done by a qualified or competent person, not a volunteer. Enter who did the work and attach their completed certificate or report.
          </div>
          {info.law && <div style={{ ...C.muted, marginBottom: 12 }}><b style={{ color: "#aabbcc" }}>Why it is required:</b> {info.law}</div>}
          {Scope()}
          <label style={C.label}>Contractor or company *</label>
          <input style={inp} value={f.company} onChange={(e) => set1({ company: e.target.value })} placeholder="e.g. Yorkshire Fire Protection Ltd" />
          <label style={{ ...C.label, marginTop: 12 }}>Engineer name</label>
          <input style={inp} value={f.engineer} onChange={(e) => set1({ engineer: e.target.value })} placeholder="Name of the person who attended" />
          <label style={{ ...C.label, marginTop: 12 }}>Phone number</label>
          <input style={inp} inputMode="tel" value={f.phone} onChange={(e) => set1({ phone: e.target.value })} />
          <label style={{ ...C.label, marginTop: 12 }}>Certificate or report number</label>
          <input style={inp} value={f.certNo} onChange={(e) => set1({ certNo: e.target.value })} />
          <label style={{ ...C.label, marginTop: 12 }}>Date of visit *</label>
          <input type="date" style={inp} value={f.date} onChange={(e) => set1({ date: e.target.value })} />
          <label style={{ ...C.label, marginTop: 12 }}>Next due date on the certificate (optional)</label>
          <input type="date" style={inp} value={f.nextDue} onChange={(e) => set1({ nextDue: e.target.value })} />
          <div style={{ ...C.muted, marginTop: 4 }}>Leave blank to use the usual interval ({FREQ[c.freq].label.toLowerCase()}).</div>
          <label style={{ ...C.label, marginTop: 12 }}>Completed certificate or report * (photo or PDF)</label>
          <input type="file" accept="image/*,.pdf" style={{ ...C.muted, width: "100%" }} onChange={(e) => set1({ file: e.target.files && e.target.files[0] })} />
          {f.file && <div style={{ ...C.muted, marginTop: 4 }}>{f.file.name}</div>}
          <label style={{ ...C.label, marginTop: 12 }}>Result</label>
          <div style={{ display: "flex", gap: 8 }}>
            {[["pass", "Passed"], ["fail", "Action needed"]].map(([v, t]) => <button key={v} onClick={() => set1({ result: v })} style={{ ...ghost, flex: 1, minHeight: 46, borderRadius: 10, ...(f.result === v ? { background: v === "pass" ? "#10b98133" : "#ef444433", color: "#fff", border: `1px solid ${v === "pass" ? "#10b981" : "#ef4444"}` } : {}) }}>{t}</button>)}
          </div>
          <label style={{ ...C.label, marginTop: 12 }}>Notes (optional)</label>
          <textarea style={{ ...inp, minHeight: 70, resize: "vertical" }} value={f.note} onChange={(e) => set1({ note: e.target.value })} placeholder="e.g. 2 extinguishers replaced, re-test in 3 months" />
          <div style={{ ...C.muted, margin: "12px 0 8px" }}>Recorded by <b style={{ color: "#fff" }}>{whoName(user)}</b></div>
          <button style={big} disabled={f.busy} onClick={() => submit(c)}>{f.busy ? "Uploading..." : "Save contractor visit"}</button>
          <button style={{ ...bigGhost, marginTop: 8 }} onClick={() => setForm(false)}>Cancel</button>
        </div>}
      </div>
    );
  };

  return (
    <div style={wrap}>
      <h2 style={{ ...C.h, fontSize: 24, margin: "0 0 12px" }}>Compliance checks</h2>
      {list.length === 0 ? (
        <div style={C.card}>
          <div style={C.muted}>No checks set up yet. Load the suggested list for a licensed clubhouse and ground, then remove anything you do not have. Every check starts with no date, so nothing shows as overdue until you enter when it was last done.</div>
          {isAdmin && <button style={{ ...big, marginTop: 12 }} onClick={seed}>Load suggested checks</button>}
        </div>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            {["overdue", "soon", "none"].map((st) => <div key={st} onClick={() => setStatusF(statusF === st ? null : st)} style={{ flex: 1, background: statusF === st ? CHK_COL[st] + "33" : "#191740", border: `${statusF === st ? 2 : 1}px solid ${CHK_COL[st]}${statusF === st ? "" : "55"}`, borderRadius: 12, padding: "10px 8px", textAlign: "center", cursor: "pointer", boxSizing: "border-box" }}>
              <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 28, fontWeight: 900, color: CHK_COL[st] }}>{count(st)}</div>
              <div style={{ fontSize: 11, color: "#8899bb" }}>{CHK_TXT[st]}</div>
            </div>)}
          </div>
          <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8, marginBottom: 6, WebkitOverflowScrolling: "touch" }}>
            {[null, ...Array.from(new Set(list.map(groupOf))).sort()].map((g) => <button key={g || "all"} onClick={() => setGroupF(groupF === g ? null : g)} style={{ ...ghost, flexShrink: 0, minHeight: 38, borderRadius: 19, padding: "6px 14px", whiteSpace: "nowrap", ...(groupF === g ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{g || "All"}</button>)}
          </div>
          {(statusF || groupF) && <div style={{ ...C.muted, marginBottom: 8 }}>Showing {[statusF && CHK_TXT[statusF].toLowerCase(), groupF].filter(Boolean).join(" in ")}. <span style={{ color: "#6aa8ff", cursor: "pointer", textDecoration: "underline" }} onClick={() => { setStatusF(null); setGroupF(null); }}>Show everything</span></div>}
          <div style={{ ...C.muted, margin: "-4px 0 12px" }}>🔧 means a qualified contractor must do the check.</div>
          {FREQ_ORDER.map((fr) => {
            const rows = list.filter((c) => c.freq === fr && (!groupF || groupOf(c) === groupF) && (!statusF || c.st.state === statusF || (statusF === "overdue" && c.st.state === "fail"))).sort((a, b) => rank[a.st.state] - rank[b.st.state] || (a.name || "").localeCompare(b.name || ""));
            if (!rows.length) return null;
            return (
              <div key={fr} style={C.card}>
                <h3 style={C.h}>{FREQ[fr].label}</h3>
                {rows.map((c) => (
                  <div key={c.id} style={{ borderTop: "1px solid #ffffff0f" }}>
                    <div onClick={() => open(c)} style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 0", cursor: "pointer", minHeight: 48 }}>
                      <span style={{ width: 4, alignSelf: "stretch", borderRadius: 2, background: CHK_COL[c.st.state] }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ color: "#fff", fontSize: 14 }}>{c.name}{infoOf(c).mode === "pro" ? <span title="Needs a contractor" aria-label="Needs a contractor" style={{ marginLeft: 6 }}>🔧</span> : null}</div>
                        <div style={C.muted}>{groupOf(c)}</div>
                      </div>
                      <div style={{ textAlign: "right", flexShrink: 0 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: CHK_COL[c.st.state], whiteSpace: "nowrap" }}>{CHK_TXT[c.st.state]}</div>
                        {c.lastDone && <div style={{ fontSize: 11, color: "#8899bb", whiteSpace: "nowrap" }}>({fmt(c.lastDone)})</div>}
                      </div>
                    </div>
                    {openId === c.id && Detail({ c })}
                  </div>
                ))}
              </div>
            );
          })}
          {isAdmin && (
            <div style={C.card}>
              <h3 style={C.h}>Add a check</h3>
              <input style={inp} placeholder="e.g. Defibrillator check" value={nName} onChange={(e) => setNName(e.target.value)} />
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <select style={{ ...C.input, flex: 1, minHeight: 46 }} value={nFreq} onChange={(e) => setNFreq(e.target.value)}>{FREQ_ORDER.map((k) => <option key={k} value={k}>{FREQ[k].label}</option>)}</select>
                <select style={{ ...C.input, flex: 1, minHeight: 46 }} value={nMode} onChange={(e) => setNMode(e.target.value)}><option value="self">Done in-house</option><option value="pro">Needs a contractor</option></select>
              </div>
              <button style={{ ...big, marginTop: 8 }} onClick={addCheck}>Add</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Settings (energy supplier, usage calendars, access) ─────────────────────
function EnergySettings({ db, user, settings }) {
  const [f, setF] = useState(null);
  useEffect(() => {
    if (f || !settings) return;
    const rs = toArr(settings.rates).length ? toArr(settings.rates) : DEFAULTS.rates;
    setF({ cycleDay: String(settings.cycleDay || DEFAULTS.cycleDay), standing: String(settings.standing != null ? settings.standing : DEFAULTS.standing), levy: String(settings.levy != null ? settings.levy : DEFAULTS.levy), vat: String(settings.vat != null ? settings.vat : DEFAULTS.vat), grace: String(settings.grace != null ? settings.grace : DEFAULTS.grace),
      rates: rs.map((r) => (r.start === "00:30" && r.end === "07:30" ? { start: "00:00", end: "07:00", pence: String(r.pence) } : r.start === "07:30" && r.end === "24:00" ? { start: "07:00", end: "24:00", pence: String(r.pence) } : { start: r.start, end: r.end, pence: String(r.pence) })) });
  }, [settings, f]);
  if (!f) return <div style={C.card}><div style={C.muted}>Loading...</div></div>;
  const set1 = (p) => setF({ ...f, ...p });
  const save = async () => {
    await update(ref(db, "cic/settings/energy"), { cycleDay: +f.cycleDay || 11, standing: +f.standing || 0, vat: +f.vat || 0, levy: +f.levy || 0, grace: +f.grace || 0, rates: f.rates.map((r) => ({ start: r.start, end: r.end, pence: +r.pence || 0 })), savedBy: user.email, savedAt: Date.now() });
    alert("Energy settings saved.");
  };
  return (
    <div style={C.card}>
      <h3 style={C.h}>Energy supplier</h3>
      <div style={C.muted}>Set from the Valda contract. You only need to change these if the supplier or tariff changes. Old invoices keep the rates they were made with.</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
        <Field label="Cycle starts on day"><input style={{ ...C.input, minHeight: 44, fontSize: 16 }} inputMode="numeric" value={f.cycleDay} onChange={(e) => set1({ cycleDay: e.target.value })} /></Field>
        <Field label="Standing charge (p/day)"><input style={{ ...C.input, minHeight: 44, fontSize: 16 }} inputMode="decimal" value={f.standing} onChange={(e) => set1({ standing: e.target.value })} /></Field>
        <Field label="Levy (p/kWh)"><input style={{ ...C.input, minHeight: 44, fontSize: 16 }} inputMode="decimal" value={f.levy} onChange={(e) => set1({ levy: e.target.value })} /></Field>
        <Field label="VAT %"><input style={{ ...C.input, minHeight: 44, fontSize: 16 }} inputMode="decimal" value={f.vat} onChange={(e) => set1({ vat: e.target.value })} /></Field>
        <Field label="Grace (minutes)"><input style={{ ...C.input, minHeight: 44, fontSize: 16 }} inputMode="numeric" value={f.grace} onChange={(e) => set1({ grace: e.target.value })} /></Field>
      </div>
      <label style={{ ...C.label, marginTop: 12 }}>Unit rate bands (pence per kWh)</label>
      {f.rates.map((r, i) => (
        <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, alignItems: "center" }}>
          <input type="time" style={{ ...C.input, width: 110, minHeight: 44 }} value={r.start} onChange={(e) => set1({ rates: f.rates.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
          <span style={C.muted}>to</span>
          <input style={{ ...C.input, width: 80, minHeight: 44 }} value={r.end} onChange={(e) => set1({ rates: f.rates.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} placeholder="24:00" />
          <input style={{ ...C.input, width: 90, minHeight: 44 }} inputMode="decimal" value={r.pence} onChange={(e) => set1({ rates: f.rates.map((x, j) => (j === i ? { ...x, pence: e.target.value } : x)) })} placeholder="p/kWh" />
          {f.rates.length > 1 && <button style={danger} onClick={() => set1({ rates: f.rates.filter((_, j) => j !== i) })}>✕</button>}
        </div>
      ))}
      <button style={ghost} onClick={() => set1({ rates: [...f.rates, { start: "00:00", end: "07:00", pence: "" }] })}>+ Add a rate band</button>
      <button style={{ ...big, marginTop: 14 }} onClick={save}>Save energy settings</button>
    </div>
  );
}

function EnergyAdjust({ db, user, settings, meter, cal, fixtures }) {
  const [st, setSt] = useState(null);
  const [ov, setOv] = useState({ base: "", p1: "", p2: "", reason: "" });
  useEffect(() => {
    if (st || !settings) return;
    setSt(toArr(settings.standingChanges).map((c) => ({ from: c.from, pence: String(c.pence) })));
    const o = settings.overrides || {};
    setOv({ base: o.base != null ? String(o.base) : "", p1: o.p1 != null ? String(o.p1) : "", p2: o.p2 != null ? String(o.p2) : "", reason: o.reason || "" });
  }, [settings, st]);
  const days = useMemo(() => Object.keys(meter).sort(), [meter]);
  const fullCal = useMemo(() => ({ p1: toArr(cal.p1), bld: toArr(cal.bld), p2: [...toArr(cal.p2), ...fixtureEntries(fixtures)] }), [cal, fixtures]);
  const baseMap = useMemo(() => E.baseloadByMonth(meter), [meter]);
  const measured = useMemo(() => (days.length ? E.measureLoads(meter, fullCal, baseMap, days[0], days[days.length - 1]) : { p1: null, p2: null }), [meter, fullCal, baseMap, days]);
  if (!st) return null;
  const anyOv = ov.base !== "" || ov.p1 !== "" || ov.p2 !== "";
  const saveSt = async () => { await update(ref(db, "cic/settings/energy"), { standingChanges: st.filter((c) => c.from).map((c) => ({ from: c.from, pence: +c.pence || 0 })), savedBy: user.email, savedAt: Date.now() }); alert("Standing charge changes saved."); };
  const saveOv = async () => {
    if (anyOv && !ov.reason.trim()) return alert("Give a reason for the manual override. It is recorded with the bill.");
    const o = anyOv ? { base: ov.base !== "" ? +ov.base : null, p1: ov.p1 !== "" ? +ov.p1 : null, p2: ov.p2 !== "" ? +ov.p2 : null, reason: ov.reason.trim() } : null;
    await update(ref(db, "cic/settings/energy"), { overrides: o, savedBy: user.email, savedAt: Date.now() });
    alert(anyOv ? "Overrides saved. They apply to every calculation until you clear them." : "Overrides cleared.");
  };
  const months = Object.keys(baseMap).sort().slice(-4);
  const inpS = { ...C.input, minHeight: 44, fontSize: 16 };
  return (
    <>
      <div style={C.card}>
        <h3 style={C.h}>Standing charge changes</h3>
        <div style={C.muted}>Only needed if the supplier changes the daily standing charge part way through a billing period.</div>
        {st.map((c, i) => (
          <div key={i} style={{ display: "flex", gap: 8, margin: "8px 0", alignItems: "center" }}>
            <span style={C.muted}>From</span><input type="date" style={{ ...inpS, width: 150 }} value={c.from} onChange={(e) => setSt(st.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
            <input style={{ ...inpS, width: 100 }} inputMode="decimal" placeholder="p/day" value={c.pence} onChange={(e) => setSt(st.map((x, j) => (j === i ? { ...x, pence: e.target.value } : x)))} />
            <button style={danger} onClick={() => setSt(st.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button style={ghost} onClick={() => setSt([...st, { from: "", pence: "" }])}>+ Add a change</button><button style={primary} onClick={saveSt}>Save</button></div>
      </div>
      <div style={C.card}>
        <h3 style={C.h}>Measured loads</h3>
        <div style={C.muted}>Always-on load is the quietest quarter of overnight readings each month. Floodlight loads are the typical rise during clean sessions. Leave the boxes empty to use the measured figures. Anything typed here applies to every calculation until you clear it.</div>
        <div style={{ margin: "10px 0", fontSize: 13, color: "#dde6f5", lineHeight: 1.6 }}>
          <div><b>Always-on</b> (kWh per half hour): {months.length ? months.map((m) => `${m}: ${baseMap[m].toFixed(3)}`).join(" · ") : "not enough meter data yet"}</div>
          <div><b>Pitch One</b>: {measured.p1 ? `${measured.p1.load.toFixed(2)} (${measured.p1.sessions} sessions)` : "not measurable yet"}</div>
          <div><b>Pitch Two</b>: {measured.p2 ? `${measured.p2.load.toFixed(2)} (${measured.p2.sessions} sessions)` : "not measurable yet"}</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Field label="Always-on override"><input style={inpS} inputMode="decimal" value={ov.base} onChange={(e) => setOv({ ...ov, base: e.target.value })} /></Field>
          <Field label="Pitch One override"><input style={inpS} inputMode="decimal" value={ov.p1} onChange={(e) => setOv({ ...ov, p1: e.target.value })} /></Field>
          <Field label="Pitch Two override"><input style={inpS} inputMode="decimal" value={ov.p2} onChange={(e) => setOv({ ...ov, p2: e.target.value })} /></Field>
        </div>
        {anyOv && <div style={{ marginTop: 10 }}><Field label="Reason (recorded with the bill)"><input style={inpS} value={ov.reason} onChange={(e) => setOv({ ...ov, reason: e.target.value })} /></Field></div>}
        <button style={{ ...big, marginTop: 14 }} onClick={saveOv}>{anyOv ? "Save overrides" : "Save (no overrides)"}</button>
      </div>
    </>
  );
}

function Settings({ db, user, role, settings, cal, fixtures, access, meter }) {
  const secs = role === "admin" ? ["Energy supplier", "Usage calendars", "Access"] : ["Energy supplier", "Usage calendars"];
  const [sec, setSec] = useState(secs[0]);
  return (
    <div style={wrap}>
      <h2 style={{ ...C.h, fontSize: 24, margin: "0 0 12px" }}>Settings</h2>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 10 }}>
        {secs.map((x) => <button key={x} onClick={() => setSec(x)} style={{ ...ghost, flexShrink: 0, minHeight: 40, borderRadius: 20, padding: "6px 16px", whiteSpace: "nowrap", ...(sec === x ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{x}</button>)}
      </div>
      {sec === "Energy supplier" && <><EnergySettings db={db} user={user} settings={settings} /><EnergyAdjust db={db} user={user} settings={settings} meter={meter} cal={cal} fixtures={fixtures} /></>}
      {sec === "Usage calendars" && <Calendars db={db} cal={cal} canEdit={role === "admin"} fixtures={fixtures} user={user} />}
      {sec === "Access" && role === "admin" && <Access db={db} access={access} user={user} />}
    </div>
  );
}

// ── Access (admin only) ─────────────────────────────────────────────────────
function Access({ db, access, user }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("cic");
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
      <div style={C.muted}><b>Admin</b>: everything, including this list. <b>CIC</b>: all the financials and invoices (energy, money, takings), the club calendar and checks. <b>Adult Section</b>: add and see bar takings, add events to the club calendar, and do checks, but no bills or invoices. <b>Checks only</b>: compliance checks and nothing else. People must sign in with the same Google email.</div>
      <table style={{ width: "100%", borderCollapse: "collapse", margin: "12px 0" }}>
        <tbody>{list.map((a) => <tr key={a.k}><td style={C.td}>{a.email}</td><td style={C.td}>{a.role}</td><td style={C.td}><button style={danger} onClick={() => remove(a)}>Remove</button></td></tr>)}</tbody>
      </table>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <Field label="Email" w={3}><input style={C.input} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@gmail.com" /></Field>
        <Field label="Role"><select style={C.input} value={role} onChange={(e) => setRole(e.target.value)}><option value="admin">Admin</option><option value="cic">CIC</option><option value="section">Adult Section</option><option value="checks">Checks only</option></select></Field>
        <button style={primary} onClick={add}>Add / change</button>
      </div>
    </div>
  );
}

// ── Shell ────────────────────────────────────────────────────────────────────
export default function CicSection({ db, user, role: roleRaw, fixtures, onClose }) {
  const role = roleRaw === "finance" ? "cic" : roleRaw; // the old Finance role is now CIC
  const ROLE_LABEL = { admin: "ADMIN", cic: "CIC", section: "ADULT SECTION", checks: "CHECKS ONLY" };
  const tabs = role === "checks" ? ["Checks"] : role === "section" ? ["Bar", "Events", "Checks"] : role === "cic" ? ["Energy", "Financials", "Bar", "Events", "Checks", "Settings"] : ["Energy", "Financials", "Bar", "Events", "Checks", "Settings"];
  const [tab, setTab] = useState(role === "section" ? "Bar" : role === "checks" ? "Checks" : "Financials"); // CIC and admin open on Financials, Adult Section on Bar
  const [meter, setMeter] = useState({});
  const [cal, setCal] = useState({});
  const [bills, setBills] = useState({});
  const [access, setAccess] = useState({});
  const [settings, setSettings] = useState(null);
  const [checks, setChecks] = useState({});
  const canData = role === "admin" || role === "cic";
  const narrow = useNarrow();

  useEffect(() => sub(db, "cic/checks", (v) => setChecks(v || {})), [db]);
  const alertN = useMemo(() => { const k = E.dayKey(new Date()); return Object.values(checks).filter((c) => { const st = checkStatus(c, k).state; return needsAction(st); }).length; }, [checks]);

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
          <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 18, fontWeight: 900, color: "#347ebf" }}>HMWFC Club Office</div>
          <div style={{ fontSize: 11, color: "#8899bb", letterSpacing: 1 }}>{ROLE_LABEL[role] || String(role).toUpperCase()} · {whoName(user)}</div>
        </div>
        <button style={{ ...danger, marginLeft: "auto" }} onClick={onClose}>✕ Close</button>
      </div>
      <div style={{ background: "#191740", borderBottom: "1px solid #ffffff0f", padding: narrow ? "0 6px" : "0 24px", display: "flex", gap: 4, overflowX: "auto", flexShrink: 0 }}>
        {tabs.map((s) => <button key={s} onClick={() => setTab(s)} style={{ ...C.btn, borderRadius: 0, borderBottom: tab === s ? "2px solid #347ebf" : "2px solid transparent", color: tab === s ? "#347ebf" : "#8899bb", background: "none", padding: "12px 16px" }}>{s}{s === "Checks" && alertN > 0 ? ` (${alertN})` : ""}</button>)}
      </div>
      <div style={{ flex: 1, overflowY: "auto", overscrollBehavior: "contain", WebkitOverflowScrolling: "touch", padding: narrow ? 12 : 24, paddingBottom: 80 }}>
        {tab === "Energy" && <Energy db={db} user={user} role={role} meter={meter} cal={cal} fixtures={fixtures} bills={bills} settings={settings} />}
        {tab === "Financials" && canData && <Money db={db} user={user} role={role} bills={bills} />}
        {tab === "Bar" && <Bar db={db} user={user} role={role} />}
        {tab === "Events" && <Events db={db} user={user} role={role} />}
        {tab === "Settings" && canData && <Settings db={db} user={user} role={role} settings={settings} cal={cal} fixtures={fixtures} access={access} meter={meter} />}
        {tab === "Checks" && <Checks db={db} user={user} role={role} checks={checks} />}
      </div>
    </div>
  );
}
