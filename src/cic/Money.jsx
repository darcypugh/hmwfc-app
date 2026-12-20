import { useState, useEffect, useMemo, useRef } from "react";
import { ref, set, update, push, get } from "firebase/database";
import { C, primary, ghost, danger, big, bigGhost, wrap, inp, uid, sub, gbp, todayKey, addDays, weekStart, fmtDay, fmtShort, monthLabel, whoName, prettyName, uploadFile, deleteFile } from "./ui";

const WEEK = 7 * 24 * 3600 * 1000;
const myEmail = (u) => (u.email || "").toLowerCase();
const Lbl = ({ children, top }) => <label style={{ ...C.label, marginTop: top === false ? 0 : 12 }}>{children}</label>;
const Pill = ({ color, children }) => <span style={{ fontSize: 11, fontWeight: 700, color, whiteSpace: "nowrap" }}>{children}</span>;

// ── Bar takings (one entry per day) ─────────────────────────────────────────
export function Takings({ db, user, role }) {
  const priv = role === "admin" || role === "cic";
  const [data, setData] = useState({});
  const today = todayKey();
  const [date, setDate] = useState(today);
  const [total, setTotal] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const topRef = useRef(null);
  const [cash, setCash] = useState({});
  useEffect(() => sub(db, "cic/takings", (v) => setData(v || {})), [db]);
  useEffect(() => sub(db, "cic/tabology/cashups", (v) => setCash(v || {})), [db]);
  const waiting = Object.entries(cash).map(([k, v]) => ({ ...v, k })).filter((c) => c.status === "pending" || c.status === "clash").sort((a, b) => (b.day || "").localeCompare(a.day || ""));
  const acceptCashup = async (c) => {
    if (data[c.day]) return alert(`Takings for ${fmtDay(c.day)} are already in. Dismiss this one, or edit the existing entry.`);
    if (!window.confirm(`Use ${gbp(c.suggested)} as the takings for ${fmtDay(c.day)}?`)) return;
    try {
      await set(ref(db, `cic/takings/${c.day}`), { date: c.day, total: c.suggested, note: "From the till (Tabology cash up)", byEmail: myEmail(user), byName: `${whoName(user)} (confirmed from Tabology)`, createdAt: Date.now(), till: { gross: c.gross != null ? c.gross : null, cash: c.cash != null ? c.cash : null, card: c.card != null ? c.card : null, variance: c.variance != null ? c.variance : null, net: c.net != null ? c.net : null, vat: c.vat != null ? c.vat : null } });
      await update(ref(db, `cic/tabology/cashups/${c.k}`), { status: "done" });
      const ws = weekStart(c.day); const logs = (await get(ref(db, "cic/baradmin/tasks/z-reading/log"))).val() || {};
      if (!Object.values(logs).some((e) => e.weekKey === ws)) await push(ref(db, "cic/baradmin/tasks/z-reading/log"), { weekKey: ws, date: c.day, note: "From the cash up", amount: c.gross != null ? c.gross : c.suggested, byName: whoName(user), byEmail: myEmail(user), at: Date.now() });
    } catch (e) { alert("Could not save: " + (e && e.message ? e.message : e)); }
  };
  const dismissCashup = async (c) => { if (window.confirm("Dismiss this cash up without using it?")) await update(ref(db, `cic/tabology/cashups/${c.k}`), { status: "dismissed" }); };

  const sum = (from, to) => Object.values(data).filter((e) => e.date >= from && e.date <= to).reduce((a, e) => a + (+e.total || 0), 0);
  const ws = weekStart(today);
  const thisWeek = sum(ws, addDays(ws, 6));
  const lastWeek = sum(addDays(ws, -7), addDays(ws, -1));
  const weeks = [0, 1, 2, 3, 4, 5].map((i) => { const s = addDays(ws, -7 * i); return { s, t: sum(s, addDays(s, 6)), n: Object.values(data).filter((e) => e.date >= s && e.date <= addDays(s, 6)).length }; });
  const existing = data[date];
  const canEdit = (e) => e && (priv || (e.byEmail === myEmail(user) && Date.now() - (e.createdAt || 0) < WEEK));
  const recent = Object.values(data).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);

  const reset = () => { setTotal(""); setNote(""); setEditing(false); };
  // TEMPORARY: back-fill a whole week's total (stored on the Monday)
  const [bfWeek, setBfWeek] = useState(addDays(ws, -7));
  const [bfTotal, setBfTotal] = useState("");
  const bfSave = async () => {
    const n = Number(bfTotal);
    if (bfTotal === "" || !isFinite(n) || n < 0) return alert("Enter the week's total, for example 2450.50.");
    const old = Object.values(data).filter((e) => e.date >= bfWeek && e.date <= addDays(bfWeek, 6));
    if (old.length && !window.confirm(`That week already has ${old.length} entr${old.length === 1 ? "y" : "ies"} totalling ${gbp(old.reduce((a, e) => a + (Number(e.total) || 0), 0))}. The weekly total will be added on top. Carry on?`)) return;
    if (data[bfWeek]) return alert(`${fmtDay(bfWeek)} already has an entry. Edit it below, or pick another week.`);
    await set(ref(db, `cic/takings/${bfWeek}`), { date: bfWeek, total: Math.round(n * 100) / 100, note: "Weekly total (back-filled)", byEmail: myEmail(user), byName: whoName(user), createdAt: Date.now() });
    setBfTotal("");
  };
  const pick = (d) => { setDate(d); reset(); };
  const startEdit = (e) => { setDate(e.date); setTotal(String(e.total)); setNote(e.note || ""); setEditing(true); setTimeout(() => { if (topRef.current) topRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50); };

  const save = async () => {
    if (!date) return alert("Pick the date.");
    if (date > today) return alert("That date is in the future.");
    const n = Number(total);
    if (total === "" || !isFinite(n) || n < 0) return alert("Enter the total takings, for example 420.50.");
    if (existing && !editing) return alert(`Takings for ${fmtDay(date)} have already been entered.`);
    setBusy(true);
    try {
      if (existing) await update(ref(db, `cic/takings/${date}`), { total: Math.round(n * 100) / 100, note: note.trim() || null, editedAt: Date.now(), editedBy: whoName(user) });
      else await set(ref(db, `cic/takings/${date}`), { date, total: Math.round(n * 100) / 100, note: note.trim() || null, byEmail: myEmail(user), byName: whoName(user), createdAt: Date.now() });
      reset();
    } catch (e) { alert("Could not save: " + (e && e.message ? e.message : e)); }
    setBusy(false);
  };
  const del = async () => { if (window.confirm(`Delete the takings for ${fmtDay(date)}?`)) { await set(ref(db, `cic/takings/${date}`), null); reset(); } };

  return (
    <div>
      <div style={C.card}>
        <div style={C.label}>Takings this week (Mon to Sun)</div>
        <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 44, fontWeight: 900, color: "#fff", lineHeight: 1 }}>{gbp(thisWeek)}</div>
        <div style={{ ...C.muted, marginTop: 6 }}>Last week {gbp(lastWeek)}</div>
      </div>

      {waiting.map((c) => (
        <div key={c.k} style={{ ...C.card, borderColor: "#10b98177" }}>
          <div style={{ ...C.label, color: "#10b981" }}>From the till (Tabology)</div>
          <div style={{ color: "#fff", fontSize: 15, fontWeight: 700 }}>{fmtDay(c.day)}</div>
          <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 34, fontWeight: 900, color: "#fff" }}>{gbp(c.suggested)}</div>
          <div style={{ ...C.muted, marginBottom: 8 }}>{c.actual != null ? `Counted: cash ${gbp(c.cash)} + card ${gbp(c.card)}` : "Gross sales"}{c.gross != null ? ` · gross sales ${gbp(c.gross)}` : ""}{c.expected != null ? ` · expected ${gbp(c.expected)}` : ""}{c.vat != null ? ` · VAT ${gbp(c.vat)}` : ""}{c.ranBy ? ` · run by ${String(c.ranBy).includes("@") ? prettyName(c.ranBy) : c.ranBy}` : ""}</div>
          {(() => { const cv = c.cashVar || 0, kv = c.cardVar || 0, tv = c.variance || 0; if (!cv && !kv && !tv) return null;
            const msg = tv ? `Till was ${gbp(Math.abs(tv))} ${tv < 0 ? "short" : "over"} overall` : `Cash was ${gbp(Math.abs(cv))} ${cv < 0 ? "short" : "over"} and card ${gbp(Math.abs(kv))} ${kv < 0 ? "short" : "over"}, so they cancel out (often a payment type keyed wrongly)`;
            return <div style={{ fontSize: 13, color: "#f59e0b", marginBottom: 8 }}>{msg}{tv && (cv || kv) ? ` (cash ${cv < 0 ? "-" : "+"}${gbp(Math.abs(cv))}, card ${kv < 0 ? "-" : "+"}${gbp(Math.abs(kv))})` : ""}.</div>; })()}
          {Array.isArray(c.warnings) && c.warnings.length > 0 && <div style={{ fontSize: 13, color: "#f7d9a0", marginBottom: 8 }}>Tabology warnings: {c.warnings.join("; ")}</div>}
          {c.status === "clash" && <div style={{ ...C.muted, color: "#f7d9a0", marginBottom: 8 }}>Takings were already entered for this day, so this was not added automatically.</div>}
          <div style={{ display: "flex", gap: 8 }}><button style={{ ...primary, flex: 1, minHeight: 46 }} onClick={() => acceptCashup(c)}>Use this figure</button><button style={{ ...ghost, minHeight: 46 }} onClick={() => dismissCashup(c)}>Dismiss</button></div>
        </div>
      ))}
      {priv && <div style={{ ...C.card, borderColor: "#f59e0b66" }}>
        <h3 style={C.h}>Back-fill a past week (temporary)</h3>
        <div style={{ ...C.muted, marginBottom: 8 }}>Add one total for a whole week to get history in. It is saved against the Monday.</div>
        <select style={inp} value={bfWeek} onChange={(e) => setBfWeek(e.target.value)}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52].map((i) => { const d = addDays(ws, -7 * i); return <option key={d} value={d}>Week of {fmtDay(d)}</option>; })}
        </select>
        <input style={{ ...inp, marginTop: 8 }} inputMode="decimal" placeholder="Week total £" value={bfTotal} onChange={(e) => setBfTotal(e.target.value)} />
        <button style={{ ...primary, marginTop: 10, minHeight: 46, width: "100%" }} onClick={bfSave}>Save weekly total</button>
      </div>}
      <div style={C.card} ref={topRef}>
        <h3 style={C.h}>{editing ? "Edit takings" : "Add takings"}</h3>
        <Lbl top={false}>Date</Lbl>
        <input type="date" style={inp} value={date} max={today} onChange={(e) => pick(e.target.value)} />
        {existing && !editing ? (
          <div style={{ marginTop: 12 }}>
            <div style={{ background: "#f59e0b18", border: "1px solid #f59e0b55", borderRadius: 10, padding: 12, color: "#f7d9a0", fontSize: 13, lineHeight: 1.5 }}>
              Takings for {fmtDay(date)} are already in: <b>{gbp(existing.total)}</b> entered by {existing.byName || prettyName(existing.byEmail)}.{existing.note ? ` Note: ${existing.note}` : ""} Only one entry is allowed per day.
            </div>
            {canEdit(existing) && <button style={{ ...bigGhost, marginTop: 10 }} onClick={() => startEdit(existing)}>Edit this entry</button>}
          </div>
        ) : (
          <>
            <Lbl>Total takings (£)</Lbl>
            <input style={inp} inputMode="decimal" placeholder="e.g. 420.50" value={total} onChange={(e) => setTotal(e.target.value)} />
            <Lbl>Notes (optional)</Lbl>
            <textarea style={{ ...inp, minHeight: 70, resize: "vertical" }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Home match, busy after the game" />
            <div style={{ ...C.muted, margin: "10px 0" }}>Entering as <b style={{ color: "#fff" }}>{whoName(user)}</b></div>
            <button style={big} disabled={busy} onClick={save}>{busy ? "Saving..." : editing ? "Save changes" : "Save takings"}</button>
            {editing && <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button style={{ ...bigGhost, flex: 1 }} onClick={reset}>Cancel</button>{priv && <button style={{ ...danger, minHeight: 48, borderRadius: 12 }} onClick={del}>Delete</button>}</div>}
          </>
        )}
      </div>

      <div style={C.card}>
        <h3 style={C.h}>Week by week</h3>
        {weeks.map((w) => <div key={w.s} style={{ display: "flex", justifyContent: "space-between", padding: "9px 0", borderTop: "1px solid #ffffff0f", fontSize: 14, color: "#dde6f5" }}><span>Week of {fmtShort(w.s)}<span style={C.muted}> · {w.n} {w.n === 1 ? "day" : "days"}</span></span><b style={{ color: "#fff" }}>{gbp(w.t)}</b></div>)}
      </div>

      <div style={C.card}>
        <h3 style={C.h}>Recent entries</h3>
        {recent.length === 0 && <div style={C.muted}>Nothing entered yet.</div>}
        {recent.map((e) => (
          <div key={e.date} style={{ padding: "10px 0", borderTop: "1px solid #ffffff0f", display: "flex", gap: 10, alignItems: "center" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ color: "#fff", fontSize: 14 }}>{fmtDay(e.date)}</div>
              <div style={C.muted}>{e.byName || prettyName(e.byEmail)}{e.till && e.till.variance ? ` · till ${e.till.variance < 0 ? "short" : "over"} ${gbp(Math.abs(e.till.variance))}` : e.till && (e.till.cash != null) ? "" : ""}{e.note ? ` · ${e.note}` : ""}</div>
            </div>
            <b style={{ color: "#fff" }}>{gbp(e.total)}</b>
            {canEdit(e) && <button style={{ ...ghost, padding: "6px 12px" }} onClick={() => startEdit(e)}>Edit</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Club calendar (private, for the people in the CIC section) ──────────────
export function Events({ db, user, role }) {
  const priv = role === "admin" || role === "cic";
  const [data, setData] = useState({});
  const [past, setPast] = useState(false);
  const [form, setForm] = useState(null); // null | {id?, title, date, start, end, note}
  const today = todayKey();
  useEffect(() => sub(db, "cic/events", (v) => setData(v || {})), [db]);
  const list = Object.entries(data).map(([id, e]) => ({ ...e, id })).filter((e) => (past ? e.date < today : e.date >= today))
    .sort((a, b) => (past ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || (a.start || "").localeCompare(b.start || ""));
  const mine = (e) => priv || e.byEmail === myEmail(user);
  const set1 = (p) => setForm((f) => ({ ...f, ...p }));

  const save = async () => {
    if (!form.title.trim()) return alert("Give the event a title.");
    if (!form.date) return alert("Pick the date.");
    if (form.start && form.end && form.end <= form.start) return alert("The end time must be after the start time.");
    const rec = { title: form.title.trim(), date: form.date, start: form.start || null, end: form.end || null, note: form.note.trim() || null };
    if (form.id) await update(ref(db, `cic/events/${form.id}`), { ...rec, editedAt: Date.now() });
    else await set(ref(db, `cic/events/${uid()}`), { ...rec, byEmail: myEmail(user), byName: whoName(user), createdAt: Date.now() });
    setForm(null);
  };
  const del = async (e) => { if (window.confirm(`Delete "${e.title}"?`)) await set(ref(db, `cic/events/${e.id}`), null); };

  let lastDate = null;
  return (
    <div style={wrap}>
      <h2 style={{ ...C.h, fontSize: 24, margin: "0 0 12px" }}>Club calendar</h2>
      {!form && <button style={{ ...big, marginBottom: 12 }} onClick={() => setForm({ title: "", date: today, start: "", end: "", note: "" })}>+ Add event</button>}
      {form && (
        <div style={C.card}>
          <h3 style={C.h}>{form.id ? "Edit event" : "Add event"}</h3>
          <Lbl top={false}>Title</Lbl>
          <input style={inp} value={form.title} onChange={(e) => set1({ title: e.target.value })} placeholder="e.g. Quiz night" />
          <Lbl>Date</Lbl>
          <input type="date" style={inp} value={form.date} onChange={(e) => set1({ date: e.target.value })} />
          <div style={{ display: "flex", gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}><Lbl>Starts</Lbl><input type="time" style={inp} value={form.start} onChange={(e) => set1({ start: e.target.value })} /></div>
            <div style={{ flex: 1, minWidth: 0 }}><Lbl>Ends</Lbl><input type="time" style={inp} value={form.end} onChange={(e) => set1({ end: e.target.value })} /></div>
          </div>
          <Lbl>Notes (optional)</Lbl>
          <textarea style={{ ...inp, minHeight: 70, resize: "vertical" }} value={form.note} onChange={(e) => set1({ note: e.target.value })} placeholder="e.g. Bar open from 7, two staff needed" />
          <button style={{ ...big, marginTop: 14 }} onClick={save}>{form.id ? "Save changes" : "Add to calendar"}</button>
          <button style={{ ...bigGhost, marginTop: 8 }} onClick={() => setForm(null)}>Cancel</button>
        </div>
      )}
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        {[[false, "Upcoming"], [true, "Past"]].map(([v, t]) => <button key={t} onClick={() => setPast(v)} style={{ ...ghost, flex: 1, minHeight: 42, borderRadius: 10, ...(past === v ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{t}</button>)}
      </div>
      {list.length === 0 && <div style={C.card}><div style={C.muted}>{past ? "No past events." : "No upcoming events. Tap + Add event."}</div></div>}
      {list.map((e) => {
        const head = e.date !== lastDate; lastDate = e.date;
        return (
          <div key={e.id}>
            {head && <div style={{ ...C.label, margin: "14px 0 6px", color: e.date === today ? "#10b981" : "#8899bb" }}>{e.date === today ? "Today · " : ""}{fmtDay(e.date)}</div>}
            <div style={{ ...C.card, padding: 14, marginBottom: 8 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: "#fff", fontSize: 15, fontWeight: 600 }}>{e.title}</div>
                  <div style={C.muted}>{e.start ? `${e.start}${e.end ? " to " + e.end : ""}` : "All day"} · added by {e.byName || prettyName(e.byEmail)}</div>
                  {e.note && <div style={{ color: "#dde6f5", fontSize: 13, marginTop: 6 }}>{e.note}</div>}
                </div>
                {mine(e) && <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <button style={{ ...ghost, padding: "6px 12px" }} onClick={() => setForm({ id: e.id, title: e.title, date: e.date, start: e.start || "", end: e.end || "", note: e.note || "" })}>Edit</button>
                  <button style={{ ...danger, padding: "6px 12px" }} onClick={() => del(e)}>Delete</button>
                </div>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Money ledger (bills out, money in, Just Football balance) ───────────────
const OUT_CATS = ["Electricity", "Gas", "Water", "Bar stock", "Food", "Repairs and maintenance", "Insurance", "Cleaning", "Licences and fees", "Other"];
const IN_CATS = ["Grant", "Donation", "Hire", "Other"];
const monthOf = (k) => (k || "").slice(0, 7);
const csvCell = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;

export function Money({ db, user, role, bills }) {
  const [entries, setEntries] = useState({});
  const [takings, setTakings] = useState({});
  const [form, setForm] = useState(null);
  const [step, setStep] = useState(1);
  const [filter, setFilter] = useState("all");
  const [month, setMonth] = useState("all");
  const [openId, setOpenId] = useState(null);
  const [paidDate, setPaidDate] = useState(todayKey());
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState("overview");
  const [dir, setDir] = useState("all");
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [fileOnly, setFileOnly] = useState(false);
  const today = todayKey();
  useEffect(() => { const u = [sub(db, "cic/ledger", (v) => setEntries(v || {})), sub(db, "cic/takings", (v) => setTakings(v || {}))]; return () => u.forEach((f) => f()); }, [db]);

  const all = useMemo(() => Object.entries(entries).map(([id, e]) => ({ ...e, id })), [entries]);
  const isOverdue = (e) => e.type === "out" && e.status !== "paid" && e.dueDate && e.dueDate < today;
  const dueSoon = (e) => e.type === "out" && e.status !== "paid" && e.dueDate && e.dueDate >= today && e.dueDate <= addDays(today, 7);
  const sumOf = (arr) => arr.reduce((a, e) => a + (+e.total || 0), 0);
  const overdue = all.filter(isOverdue); const soon = all.filter(dueSoon);
  const thisMonth = monthOf(today);
  const paidMonth = all.filter((e) => e.type === "out" && e.status === "paid" && monthOf(e.paidDate || e.date) === thisMonth);

  const months = useMemo(() => [...new Set([thisMonth, ...all.map((e) => monthOf(e.date)), ...Object.keys(takings).map(monthOf)])].filter(Boolean).sort().reverse(), [all, takings, thisMonth]);
  const shown = all.filter((e) => (month === "all" || monthOf(e.date) === month)
    && (filter === "all" || (filter === "out" && e.type === "out") || (filter === "in" && e.type === "in") || (filter === "unpaid" && e.type === "out" && e.status !== "paid")))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));

  // Monthly summary
  const sm = month === "all" ? thisMonth : month;
  const smE = all.filter((e) => monthOf(e.date) === sm);
  const byCat = (type) => { const m = {}; smE.filter((e) => e.type === type).forEach((e) => { m[e.category] = (m[e.category] || 0) + (+e.total || 0); }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const outTot = sumOf(smE.filter((e) => e.type === "out")); const inTot = sumOf(smE.filter((e) => e.type === "in"));
  const barTot = Object.values(takings).filter((t) => monthOf(t.date) === sm).reduce((a, t) => a + (+t.total || 0), 0);

  const invCats = [...new Set(all.filter((e) => dir === "all" || e.type === dir).map((e) => e.category).filter(Boolean))].sort();
  const invList = all.filter((e) => (dir === "all" || e.type === dir) && (cat === "all" || e.category === cat) && (month === "all" || monthOf(e.date) === month) && (!fileOnly || e.file)
    && (!q.trim() || `${e.party} ${e.ref || ""} ${e.note || ""}`.toLowerCase().includes(q.trim().toLowerCase()))).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  const invTotal = sumOf(invList);
  const parties = [...new Set(all.map((e) => e.party).filter(Boolean))].sort();
  const blank = { type: "out", party: "", category: "", date: today, total: "", vat: "", ref: "", dueDate: "", status: "due", paidDate: today, note: "", file: null };
  const startAdd = () => { setForm(blank); setStep(1); };
  const startEdit = (e) => { setForm({ id: e.id, type: e.type, party: e.party || "", category: e.category || "", date: e.date, total: String(e.total), vat: e.vat != null ? String(e.vat) : "", ref: e.ref || "", dueDate: e.dueDate || "", status: e.status || "due", paidDate: e.paidDate || today, note: e.note || "", file: null, oldFile: e.file || null, createdAt: e.createdAt, byEmail: e.byEmail, byName: e.byName }); setStep(1); setOpenId(null); };
  const set1 = (p) => setForm((f) => ({ ...f, ...p }));

  const next = () => {
    if (step === 1) { if (!form.party.trim()) return alert(form.type === "out" ? "Who is the bill from?" : "Who is the money from?"); if (!form.category) return alert("Choose a category."); }
    if (step === 2) {
      const n = Number(form.total); if (form.total === "" || !isFinite(n) || n <= 0) return alert("Enter the total amount, for example 245.60.");
      if (!form.date) return alert("Pick the date.");
      if (form.type === "out" && form.status === "paid" && !form.paidDate) return alert("Pick the date it was paid.");
    }
    setStep(step + 1);
  };
  const save = async () => {
    setBusy(true);
    try {
      const id = form.id || uid();
      let file = form.oldFile || null;
      if (form.file) { file = await uploadFile(form.file, "cic-ledger", id); if (form.oldFile && form.oldFile.path) deleteFile(form.oldFile.path); }
      const out = form.type === "out";
      const rec = { type: form.type, party: form.party.trim(), category: form.category, date: form.date, total: Math.round(Number(form.total) * 100) / 100, vat: out && form.vat !== "" ? Math.round(Number(form.vat) * 100) / 100 : null, ref: form.ref.trim() || null, dueDate: out ? form.dueDate || null : null, status: out ? form.status : "received", paidDate: out && form.status === "paid" ? form.paidDate : null, note: form.note.trim() || null, file };
      if (form.id) await update(ref(db, `cic/ledger/${id}`), { ...rec, editedAt: Date.now(), editedBy: whoName(user) });
      else await set(ref(db, `cic/ledger/${id}`), { ...rec, byEmail: myEmail(user), byName: whoName(user), createdAt: Date.now() });
      setForm(null);
    } catch (e) { alert("Could not save: " + (e && e.message ? e.message : e)); }
    setBusy(false);
  };
  const markPaid = async (e) => { if (!paidDate) return alert("Pick the date it was paid."); await update(ref(db, `cic/ledger/${e.id}`), { status: "paid", paidDate, editedAt: Date.now(), editedBy: whoName(user) }); };
  const del = async (e) => { if (!window.confirm(`Delete this entry (${e.party}, ${gbp(e.total)})? This cannot be undone.`)) return; if (e.file && e.file.path) deleteFile(e.file.path); await set(ref(db, `cic/ledger/${e.id}`), null); setOpenId(null); };
  const exportCsv = () => {
    const rows = [["Date", "Type", "Party", "Category", "Reference", "Total", "VAT", "Due date", "Status", "Paid date", "Notes", "Entered by"]];
    shown.slice().reverse().forEach((e) => rows.push([e.date, e.type === "out" ? "Money out" : "Money in", e.party, e.category, e.ref || "", (+e.total).toFixed(2), e.vat != null ? (+e.vat).toFixed(2) : "", e.dueDate || "", e.status, e.paidDate || "", e.note || "", e.byName || prettyName(e.byEmail)]));
    if (filter === "all" || filter === "in") {
      const byM = {};
      Object.values(takings).forEach((t) => { const m = monthOf(t.date); if (month === "all" || m === month) byM[m] = (byM[m] || 0) + (+t.total || 0); });
      Object.keys(byM).sort().forEach((m) => rows.push([m + "-01", "Money in", "Bar takings", "Bar takings", "Monthly total", byM[m].toFixed(2), "", "", "paid", "", "Total of daily bar takings for " + m, ""]));
    }
    const blob = new Blob([rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `CIC-ledger-${month === "all" ? "all" : month}.csv`; a.click();
  };
  const cats = form && form.type === "in" ? IN_CATS : OUT_CATS;
  const tile = (n, label, col, amt) => <div style={{ flex: 1, background: "#191740", border: `1px solid ${col}55`, borderRadius: 12, padding: "10px 6px", textAlign: "center" }}><div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 24, fontWeight: 900, color: col }}>{amt}</div><div style={{ fontSize: 11, color: "#8899bb" }}>{label}{n != null ? ` (${n})` : ""}</div></div>;

  return (
    <div style={wrap}>
      <h2 style={{ ...C.h, fontSize: 24, margin: "0 0 12px" }}>Financials</h2>
      {!form && <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        {[["overview", "Overview"], ["invoices", "Invoices"]].map(([v, t]) => <button key={v} onClick={() => setView(v)} style={{ ...ghost, flex: 1, minHeight: 44, borderRadius: 12, ...(view === v ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{t}</button>)}
      </div>}
      {!form && view === "invoices" && <>
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8 }}>
          {[["all", "All"], ["out", "Money out"], ["in", "Money in"]].map(([v, t]) => <button key={v} onClick={() => { setDir(v); setCat("all"); }} style={{ ...ghost, flexShrink: 0, minHeight: 38, borderRadius: 19, padding: "6px 14px", ...(dir === v ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{t}</button>)}
          <button onClick={() => setFileOnly(!fileOnly)} style={{ ...ghost, flexShrink: 0, minHeight: 38, borderRadius: 19, padding: "6px 14px", ...(fileOnly ? { background: "#10b98133", color: "#fff", border: "1px solid #10b981" } : {}) }}>With file only</button>
        </div>
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8 }}>
          {["all", ...invCats].map((c) => <button key={c} onClick={() => setCat(c)} style={{ ...ghost, flexShrink: 0, minHeight: 36, borderRadius: 18, padding: "5px 12px", whiteSpace: "nowrap", ...(cat === c ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{c === "all" ? "All categories" : c}</button>)}
        </div>
        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <input style={{ ...inp, flex: 1 }} placeholder="Search name, reference or notes" value={q} onChange={(e) => setQ(e.target.value)} />
          <select style={{ ...C.input, width: "auto", minHeight: 46, fontSize: 15 }} value={month} onChange={(e) => setMonth(e.target.value)}><option value="all">All months</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
        </div>
        <div style={C.card}>
          <div style={{ ...C.muted, marginBottom: 6 }}>{invList.length} {invList.length === 1 ? "invoice" : "invoices"} · {gbp(invTotal)}</div>
          {invList.length === 0 && <div style={C.muted}>Nothing matches. Try clearing a filter.</div>}
          {invList.map((e) => (
            <div key={e.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 0", borderTop: "1px solid #ffffff0f", minHeight: 48 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: "#fff", fontSize: 14 }}>{e.party}</div>
                <div style={C.muted}>{fmtShort(e.date)} {e.date.slice(0, 4)} · {e.category}{e.ref ? ` · ${e.ref}` : ""}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ color: e.type === "in" ? "#10b981" : "#fff", fontWeight: 700 }}>{e.type === "in" ? "+" : ""}{gbp(e.total)}</div>
                {e.file ? <a href={e.file.url} target="_blank" rel="noreferrer" style={{ color: "#6aa8ff", fontSize: 12 }}>View invoice</a> : <span style={{ fontSize: 12, color: "#8899bb" }}>No file</span>}
              </div>
            </div>
          ))}
        </div>
      </>}
      {!form && view === "overview" && <>
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {tile(overdue.length, "Overdue", "#ef4444", gbp(sumOf(overdue)))}
          {tile(soon.length, "Due in 7 days", "#f59e0b", gbp(sumOf(soon)))}
          {tile(paidMonth.length, "Paid this month", "#10b981", gbp(sumOf(paidMonth)))}
        </div>
        <button style={{ ...big, marginBottom: 12 }} onClick={startAdd}>+ Add bill or payment</button>

        <div style={C.card}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <h3 style={{ ...C.h, margin: 0, flex: 1 }}>Totals for</h3>
            <select style={{ ...C.input, width: "auto", minHeight: 40, fontSize: 15 }} value={sm} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
          </div>
          {[["Money out", outTot, "#ef4444", byCat("out")], ["Money in", inTot + barTot, "#10b981", barTot > 0 ? [["Bar takings", barTot], ...byCat("in")] : byCat("in")]].map(([t, v, col, rows]) => <div key={t} style={{ marginBottom: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#fff", fontSize: 14, fontWeight: 700 }}><span>{t}</span><span style={{ color: col }}>{gbp(v)}</span></div>
            {rows.map(([c, a]) => <div key={c} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#8899bb", padding: "2px 0 2px 10px" }}><span>{c}</span><span>{gbp(a)}</span></div>)}
          </div>)}
          <div style={{ borderTop: "1px solid #ffffff0f", paddingTop: 8 }} />
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, color: "#fff", fontWeight: 700, paddingTop: 6 }}><span>Net for the month</span><span style={{ color: inTot + barTot - outTot >= 0 ? "#10b981" : "#ef4444" }}>{gbp(inTot + barTot - outTot)}</span></div>
        </div>

        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8 }}>
          {[["all", "All"], ["out", "Money out"], ["in", "Money in"], ["unpaid", "Unpaid"]].map(([v, t]) => <button key={v} onClick={() => setFilter(v)} style={{ ...ghost, flexShrink: 0, minHeight: 38, borderRadius: 19, padding: "6px 14px", ...(filter === v ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{t}</button>)}
          <select style={{ ...C.input, width: "auto", flexShrink: 0, minHeight: 38, borderRadius: 19 }} value={month} onChange={(e) => setMonth(e.target.value)}><option value="all">All months</option>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
        </div>
        <div style={C.card}>
          {shown.length === 0 && <div style={C.muted}>Nothing to show. Tap + Add bill or payment.</div>}
          {shown.map((e) => {
            const od = isOverdue(e); const col = e.type === "in" ? "#10b981" : od ? "#ef4444" : e.status === "paid" ? "#8899bb" : "#f59e0b";
            return (
              <div key={e.id} style={{ borderTop: "1px solid #ffffff0f" }}>
                <div onClick={() => { setOpenId(openId === e.id ? null : e.id); setPaidDate(todayKey()); }} style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 0", cursor: "pointer", minHeight: 48 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: "#fff", fontSize: 14 }}>{e.party}</div>
                    <div style={C.muted}>{fmtShort(e.date)} · {e.category}{e.ref ? ` · ${e.ref}` : ""}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ color: e.type === "in" ? "#10b981" : "#fff", fontWeight: 700 }}>{e.type === "in" ? "+" : ""}{gbp(e.total)}</div>
                    <Pill color={col}>{e.type === "in" ? "Received" : od ? "Overdue" : e.status === "paid" ? "Paid" : e.dueDate ? `Due ${fmtShort(e.dueDate)}` : "Unpaid"}</Pill>
                  </div>
                </div>
                {openId === e.id && (
                  <div style={{ paddingBottom: 14 }}>
                    <div style={{ background: "#0d0c22", borderRadius: 10, padding: "6px 12px", marginBottom: 10, fontSize: 13, color: "#dde6f5" }}>
                      {[["Date", fmtDay(e.date)], ["Total", gbp(e.total)], e.vat != null ? ["of which VAT", gbp(e.vat)] : null, e.ref ? ["Reference", e.ref] : null, e.dueDate ? ["Due", fmtDay(e.dueDate)] : null, e.paidDate ? ["Paid", fmtDay(e.paidDate)] : null, e.note ? ["Notes", e.note] : null, ["Entered by", e.byName || prettyName(e.byEmail)]].filter(Boolean).map(([k, v]) => <div key={k} style={{ display: "flex", gap: 10, padding: "5px 0" }}><span style={{ width: 92, color: "#8899bb", flexShrink: 0 }}>{k}</span><span style={{ wordBreak: "break-word" }}>{v}</span></div>)}
                      {e.file && <div style={{ display: "flex", gap: 10, padding: "5px 0" }}><span style={{ width: 92, color: "#8899bb", flexShrink: 0 }}>Attachment</span><a href={e.file.url} target="_blank" rel="noreferrer" style={{ color: "#6aa8ff", wordBreak: "break-all" }}>{e.file.name || "Open"}</a></div>}
                    </div>
                    {e.type === "out" && e.status !== "paid" && <div style={{ display: "flex", gap: 8, marginBottom: 8 }}><input type="date" style={{ ...inp, flex: 1 }} value={paidDate} max={today} onChange={(x) => setPaidDate(x.target.value)} /><button style={{ ...primary, minHeight: 46 }} onClick={() => markPaid(e)}>Mark paid</button></div>}
                    <div style={{ display: "flex", gap: 8 }}><button style={{ ...ghost, flex: 1, minHeight: 44 }} onClick={() => startEdit(e)}>Edit</button><button style={{ ...danger, minHeight: 44 }} onClick={() => del(e)}>Delete</button></div>
                  </div>
                )}
              </div>
            );
          })}
          {shown.length > 0 && <button style={{ ...ghost, marginTop: 12 }} onClick={exportCsv}>Download these as CSV</button>}
        </div>
      </>}

      {form && (
        <div style={C.card}>
          <div style={{ ...C.muted, marginBottom: 6 }}>Step {step} of 3</div>
          <h3 style={C.h}>{form.id ? "Edit entry" : form.type === "out" ? "Bill or payment out" : "Money in"}</h3>
          {step === 1 && <>
            <div style={{ display: "flex", gap: 8 }}>
              {[["out", "Money out"], ["in", "Money in"]].map(([v, t]) => <button key={v} onClick={() => set1({ type: v, category: "" })} style={{ ...ghost, flex: 1, minHeight: 48, borderRadius: 12, ...(form.type === v ? { background: v === "out" ? "#ef444433" : "#10b98133", color: "#fff", border: `1px solid ${v === "out" ? "#ef4444" : "#10b981"}` } : {}) }}>{t}</button>)}
            </div>
            <Lbl>Who is it from?</Lbl>
            <input style={inp} list="ledger-parties" value={form.party} onChange={(e) => set1({ party: e.target.value })} placeholder={form.type === "out" ? "e.g. Valda Energy" : "e.g. Hemsworth Council"} />
            <datalist id="ledger-parties">{parties.map((p) => <option key={p} value={p} />)}</datalist>
            <Lbl>Category</Lbl>
            <select style={inp} value={form.category} onChange={(e) => set1({ category: e.target.value })}><option value="">Choose...</option>{cats.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          </>}
          {step === 2 && <>
            <Lbl top={false}>{form.type === "out" ? "Invoice date" : "Date received"}</Lbl>
            <input type="date" style={inp} value={form.date} onChange={(e) => set1({ date: e.target.value })} />
            <Lbl>Total (£, including VAT)</Lbl>
            <input style={inp} inputMode="decimal" value={form.total} onChange={(e) => set1({ total: e.target.value })} placeholder="e.g. 245.60" />
            {form.type === "out" && <>
              <Lbl>of which VAT (£, optional)</Lbl>
              <input style={inp} inputMode="decimal" value={form.vat} onChange={(e) => set1({ vat: e.target.value })} />
              <Lbl>Invoice number or reference (optional)</Lbl>
              <input style={inp} value={form.ref} onChange={(e) => set1({ ref: e.target.value })} />
              <Lbl>Due date (optional)</Lbl>
              <input type="date" style={inp} value={form.dueDate} onChange={(e) => set1({ dueDate: e.target.value })} />
              <Lbl>Status</Lbl>
              <div style={{ display: "flex", gap: 8 }}>{[["due", "Not paid yet"], ["paid", "Paid"]].map(([v, t]) => <button key={v} onClick={() => set1({ status: v })} style={{ ...ghost, flex: 1, minHeight: 46, borderRadius: 10, ...(form.status === v ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{t}</button>)}</div>
              {form.status === "paid" && <><Lbl>Date paid</Lbl><input type="date" style={inp} value={form.paidDate} max={today} onChange={(e) => set1({ paidDate: e.target.value })} /></>}
            </>}
            {form.type === "in" && <><Lbl>Reference (optional)</Lbl><input style={inp} value={form.ref} onChange={(e) => set1({ ref: e.target.value })} placeholder="e.g. HMWFC-0003" /></>}
          </>}
          {step === 3 && <>
            <Lbl top={false}>{form.type === "out" ? "Photo or PDF of the invoice" : "Photo or PDF (optional)"}</Lbl>
            <input type="file" accept="image/*,.pdf" style={{ ...C.muted, width: "100%" }} onChange={(e) => set1({ file: e.target.files && e.target.files[0] })} />
            {form.file ? <div style={{ ...C.muted, marginTop: 4 }}>{form.file.name}</div> : form.oldFile ? <div style={{ ...C.muted, marginTop: 4 }}>Current: {form.oldFile.name}. Choose a file to replace it.</div> : null}
            <Lbl>Notes (optional)</Lbl>
            <textarea style={{ ...inp, minHeight: 70, resize: "vertical" }} value={form.note} onChange={(e) => set1({ note: e.target.value })} />
            <div style={{ background: "#0d0c22", borderRadius: 10, padding: 12, marginTop: 12, fontSize: 13, color: "#dde6f5", lineHeight: 1.6 }}>
              <b style={{ color: "#fff" }}>{form.party}</b> · {form.category}<br />{fmtDay(form.date)} · <b style={{ color: "#fff" }}>{gbp(form.total)}</b>{form.type === "out" ? ` · ${form.status === "paid" ? "paid " + fmtShort(form.paidDate) : form.dueDate ? "due " + fmtShort(form.dueDate) : "not paid yet"}` : " · received"}
            </div>
          </>}
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button style={{ ...bigGhost, flex: 1 }} onClick={() => (step === 1 ? setForm(null) : setStep(step - 1))}>{step === 1 ? "Cancel" : "Back"}</button>
            {step < 3 ? <button style={{ ...big, flex: 2 }} onClick={next}>Next</button> : <button style={{ ...big, flex: 2 }} disabled={busy} onClick={save}>{busy ? "Saving..." : form.id ? "Save changes" : "Save"}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
