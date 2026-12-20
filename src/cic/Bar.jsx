import { useState, useEffect, useMemo, useRef } from "react";
import { ref, set, update, push } from "firebase/database";
import { C, primary, ghost, danger, big, bigGhost, wrap, inp, uid, sub, gbp, todayKey, addDays, weekStart, fmtDay, fmtShort, whoName, prettyName } from "./ui";
import { Takings } from "./Money";

const myEmail = (u) => (u.email || "").toLowerCase();
const Lbl = ({ children, top }) => <label style={{ ...C.label, marginTop: top === false ? 0 : 12 }}>{children}</label>;
const CATS = ["Draught", "Bottles and cans", "Soft drinks", "Snacks and crisps", "Confectionery", "Food", "Cups, trays and lids", "Cleaning", "Other"];
const UNITS = ["kegs", "cases", "boxes", "trays", "packs", "bottles", "cans", "lids", "sleeves", "each"];
const qtyStr = (n) => (Math.round((+n || 0) * 100) / 100).toString();
const isLow = (i) => i.low != null && i.low !== "" && (+i.qty || 0) <= +i.low;
const daysAgo = (ms) => Math.floor((Date.now() - ms) / 86400000);

// ── Stock ───────────────────────────────────────────────────────────────────
function Stock({ db, user, role, items, meta }) {
  const priv = role === "admin" || role === "cic";
  const [mode, setMode] = useState("list"); // list | add | count | edit
  const [openId, setOpenId] = useState(null);
  const [delivery, setDelivery] = useState("");
  const [f, setF] = useState({ name: "", category: CATS[0], unit: "kegs", qty: "", low: "" });
  const [counts, setCounts] = useState({});
  const [busy, setBusy] = useState(false);
  const topRef = useRef(null);
  const list = useMemo(() => Object.entries(items).map(([id, v]) => ({ ...v, id })).sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.name.localeCompare(b.name)), [items]);
  const lowN = list.filter(isLow).length;
  const toTop = () => setTimeout(() => { if (topRef.current) topRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
  const set1 = (p) => setF((x) => ({ ...x, ...p }));
  const logOf = (type, qty, newQty) => ({ type, qty, newQty, byName: whoName(user), byEmail: myEmail(user), at: Date.now() });

  const saveItem = async () => {
    if (!f.name.trim()) return alert("Give the item a name, for example Madri.");
    if (!f.unit.trim()) return alert("Say what it is counted in, for example kegs.");
    const q = f.qty === "" ? 0 : Number(f.qty); if (!isFinite(q) || q < 0) return alert("Enter how many you have now.");
    if (f.low !== "" && (!isFinite(Number(f.low)) || Number(f.low) < 0)) return alert("The low level must be a number, or leave it empty.");
    const rec = { name: f.name.trim(), category: f.category, unit: f.unit.trim(), low: f.low === "" ? null : Number(f.low) };
    setBusy(true);
    try {
      if (f.id) await update(ref(db, `cic/stock/items/${f.id}`), rec);
      else { const id = uid(); await set(ref(db, `cic/stock/items/${id}`), { ...rec, qty: q, createdAt: Date.now(), byName: whoName(user), lastChangeAt: Date.now() }); await push(ref(db, `cic/stock/items/${id}/log`), logOf("start", q, q)); }
      setMode("list"); setF({ name: "", category: CATS[0], unit: "kegs", qty: "", low: "" });
    } catch (e) { alert("Could not save: " + (e && e.message ? e.message : e)); }
    setBusy(false);
  };
  const addDelivery = async (i) => {
    const n = Number(delivery); if (delivery === "" || !isFinite(n) || n <= 0) return alert("Enter how many came in, for example 3.");
    const nq = (+i.qty || 0) + n;
    await update(ref(db, `cic/stock/items/${i.id}`), { qty: nq, lastChangeAt: Date.now() });
    await push(ref(db, `cic/stock/items/${i.id}/log`), logOf("delivery", n, nq));
    setDelivery("");
  };
  const startCount = () => { const c = {}; list.forEach((i) => { c[i.id] = qtyStr(i.qty); }); setCounts(c); setMode("count"); toTop(); };
  const saveCount = async () => {
    for (const i of list) { const v = Number(counts[i.id]); if (counts[i.id] === "" || !isFinite(v) || v < 0) return alert(`Check the count for ${i.name}.`); }
    setBusy(true);
    try {
      const now = Date.now(); const patch = {};
      for (const i of list) {
        const v = Number(counts[i.id]);
        patch[`cic/stock/items/${i.id}/qty`] = v; patch[`cic/stock/items/${i.id}/lastCountAt`] = now; patch[`cic/stock/items/${i.id}/lastChangeAt`] = now;
        if (v !== (+i.qty || 0)) patch[`cic/stock/items/${i.id}/log/${uid()}${uid()}`] = logOf("count", v - (+i.qty || 0), v);
      }
      patch["cic/stock/meta"] = { lastCountAt: now, lastCountBy: whoName(user) };
      await update(ref(db), patch);
      setMode("list");
    } catch (e) { alert("Could not save: " + (e && e.message ? e.message : e)); }
    setBusy(false);
  };
  const del = async (i) => { if (window.confirm(`Delete ${i.name} from the stock list?`)) { await set(ref(db, `cic/stock/items/${i.id}`), null); setOpenId(null); } };
  const editItem = (i) => { setF({ id: i.id, name: i.name, category: i.category, unit: i.unit, qty: String(i.qty), low: i.low == null ? "" : String(i.low) }); setMode("edit"); toTop(); };

  let lastCat = null;
  return (
    <div ref={topRef}>
      {mode === "list" && <>
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button style={{ ...big, flex: 2 }} disabled={!list.length} onClick={startCount}>Update stock count</button>
          <button style={{ ...bigGhost, flex: 1 }} onClick={() => { setF({ name: "", category: CATS[0], unit: "kegs", qty: "", low: "" }); setMode("add"); toTop(); }}>+ Add item</button>
        </div>
        <div style={{ ...C.muted, marginBottom: 8 }}>{list.length} {list.length === 1 ? "item" : "items"}{lowN ? ` · ` : ""}{lowN ? <b style={{ color: "#ef4444" }}>{lowN} low</b> : ""}{meta && meta.lastCountAt ? ` · last counted ${fmtShort(new Date(meta.lastCountAt).toISOString().slice(0, 10))} by ${meta.lastCountBy}` : ""}</div>
        {list.length === 0 && <div style={C.card}><div style={C.muted}>No stock items yet. Tap + Add item to add the first one, for example Madri in kegs. Each item has its own low level, so the Overview can tell you when it is running low.</div></div>}
        {list.map((i) => {
          const head = i.category !== lastCat; lastCat = i.category; const low = isLow(i); const out = (+i.qty || 0) <= 0;
          return (
            <div key={i.id}>
              {head && <div style={{ ...C.label, margin: "14px 0 6px" }}>{i.category}</div>}
              <div style={{ ...C.card, padding: 0, marginBottom: 8, border: low ? "1px solid #ef444477" : C.card.border }}>
                <div onClick={() => { setOpenId(openId === i.id ? null : i.id); setDelivery(""); }} style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 14px", cursor: "pointer", minHeight: 48 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: "#fff", fontSize: 15, fontWeight: 600 }}>{i.name}</div>
                    {i.low != null && <div style={C.muted}>Low at {qtyStr(i.low)} {i.unit}</div>}
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ color: low ? "#ef4444" : "#fff", fontWeight: 900, fontSize: 18 }}>{qtyStr(i.qty)} <span style={{ fontSize: 12, fontWeight: 400, color: "#8899bb" }}>{i.unit}</span></div>
                    {low && <span style={{ fontSize: 11, fontWeight: 700, color: "#ef4444" }}>{out ? "OUT" : "LOW"}</span>}
                  </div>
                </div>
                {openId === i.id && (
                  <div style={{ padding: "0 14px 14px" }}>
                    <Lbl top={false}>Delivery in ({i.unit})</Lbl>
                    <div style={{ display: "flex", gap: 8 }}><input style={{ ...inp, flex: 1 }} inputMode="decimal" placeholder="e.g. 3" value={delivery} onChange={(e) => setDelivery(e.target.value)} /><button style={{ ...primary, minHeight: 46 }} onClick={() => addDelivery(i)}>Add</button></div>
                    <div style={{ ...C.muted, marginTop: 6 }}>Adds to what you have now. {i.lastChangeAt ? `Last changed ${fmtShort(new Date(i.lastChangeAt).toISOString().slice(0, 10))}.` : ""}</div>
                    {priv && <div style={{ display: "flex", gap: 8, marginTop: 10 }}><button style={{ ...ghost, flex: 1, minHeight: 44 }} onClick={() => editItem(i)}>Edit item</button><button style={{ ...danger, minHeight: 44 }} onClick={() => del(i)}>Delete</button></div>}
                    {i.log && <details style={{ marginTop: 10 }}><summary style={{ ...C.muted, cursor: "pointer", minHeight: 32 }}>History</summary>
                      {Object.values(i.log).sort((a, b) => b.at - a.at).slice(0, 8).map((l, k) => <div key={k} style={{ fontSize: 12, color: "#dde6f5", padding: "5px 0", borderTop: "1px solid #ffffff0f" }}>{fmtShort(new Date(l.at).toISOString().slice(0, 10))} · {l.byName || prettyName(l.byEmail)} · {l.type === "delivery" ? `delivery +${qtyStr(l.qty)}` : l.type === "start" ? `started at ${qtyStr(l.newQty)}` : `count ${l.qty >= 0 ? "+" : ""}${qtyStr(l.qty)}`} → {qtyStr(l.newQty)}</div>)}
                    </details>}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </>}

      {(mode === "add" || mode === "edit") && (
        <div style={C.card}>
          <h3 style={C.h}>{mode === "edit" ? "Edit item" : "Add a stock item"}</h3>
          <Lbl top={false}>Name</Lbl>
          <input style={inp} value={f.name} onChange={(e) => set1({ name: e.target.value })} placeholder="e.g. Madri" />
          <Lbl>Type</Lbl>
          <select style={inp} value={f.category} onChange={(e) => set1({ category: e.target.value })}>{CATS.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <Lbl>Counted in</Lbl>
          <input style={inp} list="stock-units" value={f.unit} onChange={(e) => set1({ unit: e.target.value })} placeholder="e.g. kegs" />
          <datalist id="stock-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
          {mode === "add" && <><Lbl>How many do you have now?</Lbl><input style={inp} inputMode="decimal" value={f.qty} onChange={(e) => set1({ qty: e.target.value })} placeholder="e.g. 3" /></>}
          <Lbl>Tell me when it is at or below (optional)</Lbl>
          <input style={inp} inputMode="decimal" value={f.low} onChange={(e) => set1({ low: e.target.value })} placeholder="e.g. 1" />
          <div style={{ ...C.muted, marginTop: 4 }}>The Overview lists the item as low once the count reaches this number.</div>
          <button style={{ ...big, marginTop: 14 }} disabled={busy} onClick={saveItem}>{busy ? "Saving..." : mode === "edit" ? "Save changes" : "Add item"}</button>
          <button style={{ ...bigGhost, marginTop: 8 }} onClick={() => setMode("list")}>Cancel</button>
        </div>
      )}

      {mode === "count" && (
        <div style={C.card}>
          <h3 style={C.h}>Stock count</h3>
          <div style={{ ...C.muted, marginBottom: 8 }}>Count what is on the shelves and in the cellar now, and type the number for each item. Anything you do not change is treated as correct.</div>
          {list.map((i) => <div key={i.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderTop: "1px solid #ffffff0f" }}>
            <div style={{ flex: 1, minWidth: 0, color: "#fff", fontSize: 14 }}>{i.name}<div style={C.muted}>{i.category}</div></div>
            <input style={{ ...inp, width: 84, textAlign: "center" }} inputMode="decimal" value={counts[i.id] == null ? "" : counts[i.id]} onChange={(e) => setCounts({ ...counts, [i.id]: e.target.value })} />
            <span style={{ ...C.muted, width: 54 }}>{i.unit}</span>
          </div>)}
          <div style={{ ...C.muted, margin: "12px 0 8px" }}>Counted by <b style={{ color: "#fff" }}>{whoName(user)}</b></div>
          <button style={big} disabled={busy} onClick={saveCount}>{busy ? "Saving..." : "Save count"}</button>
          <button style={{ ...bigGhost, marginTop: 8 }} onClick={() => setMode("list")}>Cancel</button>
        </div>
      )}
    </div>
  );
}

// ── Bar admin (weekly cleaning and Z-readings) ─────────────────────────────
const SEED_TASKS = { "z-reading": { name: "Z-reading", amount: true, how: "Run the Z-reading on the till at the end of the week and file the printout." }, "cleaning": { name: "Bar cleaning", amount: false, how: "Weekly clean of the bar, pumps, drip trays, fridges and floor." } };

function BarAdmin({ db, user, role, data }) {
  const priv = role === "admin" || role === "cic";
  const today = todayKey(); const ws = weekStart(today); const pws = addDays(ws, -7);
  const tasks = data && data.tasks ? Object.entries(data.tasks).map(([id, t]) => ({ ...t, id })) : [];
  const [openId, setOpenId] = useState(null);
  const [f, setF] = useState({ date: today, note: "", amount: "" });
  const [nName, setNName] = useState("");
  const [nAmt, setNAmt] = useState(false);

  useEffect(() => { // first time only: create the two starting tasks
    if (data === null || data.seeded) return; // wait until the data has loaded
    update(ref(db, "cic/baradmin"), { seeded: true, ...Object.fromEntries(Object.entries(SEED_TASKS).map(([id, t]) => [`tasks/${id}`, { ...t, createdAt: Date.now() }])) }).catch(() => {});
  }, [db, data]);

  const entries = (t) => Object.entries(t.log || {}).map(([k, v]) => ({ ...v, k })).sort((a, b) => b.weekKey.localeCompare(a.weekKey) || b.at - a.at);
  const sign = async (t) => {
    if (!f.date) return alert("Pick the date it was done.");
    if (f.date > today) return alert("That date is in the future.");
    if (t.amount && f.amount !== "" && !isFinite(Number(f.amount))) return alert("Enter the Z-reading total as a number.");
    const wk = weekStart(f.date);
    if (entries(t).some((e) => e.weekKey === wk)) return alert(`${t.name} has already been signed off for the week of ${fmtShort(wk)}.`);
    await push(ref(db, `cic/baradmin/tasks/${t.id}/log`), { weekKey: wk, date: f.date, note: f.note.trim() || null, amount: t.amount && f.amount !== "" ? Math.round(Number(f.amount) * 100) / 100 : null, byName: whoName(user), byEmail: myEmail(user), at: Date.now() });
    setOpenId(null); setF({ date: today, note: "", amount: "" });
  };
  const delLog = async (t, e) => { if (window.confirm(`Delete this sign-off (${fmtDay(e.date)})?`)) await set(ref(db, `cic/baradmin/tasks/${t.id}/log/${e.k}`), null); };
  const addTask = async () => { if (!nName.trim()) return alert("Give the task a name."); await set(ref(db, `cic/baradmin/tasks/${uid()}`), { name: nName.trim(), amount: nAmt, createdAt: Date.now() }); setNName(""); setNAmt(false); };
  const delTask = async (t) => { if (window.confirm(`Remove "${t.name}" and its history?`)) await set(ref(db, `cic/baradmin/tasks/${t.id}`), null); };

  return (
    <div>
      <div style={{ ...C.muted, marginBottom: 10 }}>Weekly tasks run Monday to Sunday. Each one needs signing off once a week.</div>
      {tasks.map((t) => {
        const es = entries(t); const done = es.find((e) => e.weekKey === ws);
        const missed = !done && t.createdAt && t.createdAt < new Date(ws + "T00:00:00").getTime() && !es.some((e) => e.weekKey === pws) && t.createdAt < new Date(pws + "T23:59:59").getTime();
        return (
          <div key={t.id} style={{ ...C.card, borderColor: done ? "#10b98155" : missed ? "#ef444477" : "#f59e0b55" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ color: "#fff", fontSize: 16, fontWeight: 700 }}>{t.name}</div>{t.how && <div style={C.muted}>{t.how}</div>}</div>
              <span style={{ fontSize: 12, fontWeight: 700, color: done ? "#10b981" : "#f59e0b", whiteSpace: "nowrap" }}>{done ? "Done this week" : "To do this week"}</span>
            </div>
            {done && <div style={{ ...C.muted, marginTop: 8 }}>Signed off {fmtDay(done.date)} by {done.byName || prettyName(done.byEmail)}{done.amount != null ? ` · ${gbp(done.amount)}` : ""}{done.note ? ` · ${done.note}` : ""}</div>}
            {missed && <div style={{ marginTop: 8, fontSize: 13, color: "#ef4444" }}>Last week (week of {fmtShort(pws)}) was not signed off.</div>}
            {openId === t.id ? (
              <div style={{ marginTop: 10 }}>
                <Lbl top={false}>Date done</Lbl>
                <input type="date" style={inp} value={f.date} max={today} onChange={(e) => setF({ ...f, date: e.target.value })} />
                {t.amount && <><Lbl>Z-reading total (£, optional)</Lbl><input style={inp} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></>}
                <Lbl>Notes (optional)</Lbl>
                <input style={inp} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
                <div style={{ ...C.muted, margin: "10px 0" }}>Signing off as <b style={{ color: "#fff" }}>{whoName(user)}</b></div>
                <button style={big} onClick={() => sign(t)}>Mark as done</button>
                <button style={{ ...bigGhost, marginTop: 8 }} onClick={() => setOpenId(null)}>Cancel</button>
              </div>
            ) : (
              <button style={{ ...(done ? bigGhost : big), marginTop: 10 }} onClick={() => { setOpenId(t.id); setF({ date: today, note: "", amount: "" }); }}>{done ? "Sign off another week" : "Sign off"}</button>
            )}
            {es.length > 0 && <details style={{ marginTop: 10 }}><summary style={{ ...C.muted, cursor: "pointer", minHeight: 32 }}>History ({es.length})</summary>
              {es.slice(0, 12).map((e) => <div key={e.k} style={{ padding: "8px 0", borderTop: "1px solid #ffffff0f", fontSize: 13, color: "#dde6f5", display: "flex", gap: 8, alignItems: "center" }}>
                <div style={{ flex: 1 }}>Week of {fmtShort(e.weekKey)} · {fmtDay(e.date)} · {e.byName || prettyName(e.byEmail)}{e.amount != null ? ` · ${gbp(e.amount)}` : ""}{e.note ? <div style={C.muted}>{e.note}</div> : null}</div>
                {priv && <button style={{ ...danger, padding: "5px 10px", fontSize: 12 }} onClick={() => delLog(t, e)}>Delete</button>}
              </div>)}
            </details>}
            {priv && <button style={{ ...danger, marginTop: 10, padding: "6px 12px", fontSize: 12 }} onClick={() => delTask(t)}>Remove this task</button>}
          </div>
        );
      })}
      {role === "admin" && <RawCashups db={db} />}
      {priv && <div style={C.card}>
        <h3 style={C.h}>Add a weekly task</h3>
        <input style={inp} placeholder="e.g. Clean the beer lines" value={nName} onChange={(e) => setNName(e.target.value)} />
        <label style={{ display: "flex", gap: 10, alignItems: "center", margin: "10px 0", color: "#dde6f5", fontSize: 14 }}><input type="checkbox" checked={nAmt} onChange={(e) => setNAmt(e.target.checked)} style={{ width: 20, height: 20 }} /> Record a £ amount when signing off</label>
        <button style={big} onClick={addTask}>Add task</button>
      </div>}
    </div>
  );
}

// ── Raw cash-up data (admin only, to see exactly what Tabology sends) ──────
function RawCashups({ db }) {
  const [log, setLog] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => sub(db, "cic/tabology/log", (v) => setLog(v || {})), [db]);
  const rows = Object.entries(log || {}).map(([k, v]) => ({ ...v, k })).sort((a, b) => b.at - a.at).slice(0, 5);
  const copy = (txt) => { if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => alert("Copied."), () => alert(txt)); else alert(txt); };
  return (
    <div style={C.card}>
      <h3 style={C.h}>Raw cash-up data</h3>
      <div style={C.muted}>Exactly what Tabology sent for the last few cash ups. Admin only. Use it to see what the sales lines look like.</div>
      {log === null && <div style={{ ...C.muted, marginTop: 8 }}>Loading...</div>}
      {log && rows.length === 0 && <div style={{ ...C.muted, marginTop: 8 }}>Nothing received yet. Run a cash up (Z) on the till.</div>}
      {rows.map((r) => {
        const d = r.body && r.body.data ? r.body.data : r.body || {};
        const lines = d.plan && d.plan.invoice && Array.isArray(d.plan.invoice.lines) ? d.plan.invoice.lines : [];
        const keys = [...new Set(lines.flatMap((l) => (l && typeof l === "object" ? Object.keys(l) : [])))].slice(0, 6);
        const txt = JSON.stringify(r.body, null, 2);
        return (
          <div key={r.k} style={{ borderTop: "1px solid #ffffff0f", marginTop: 10, paddingTop: 10 }}>
            <div onClick={() => setOpen(open === r.k ? null : r.k)} style={{ display: "flex", gap: 10, cursor: "pointer", minHeight: 44, alignItems: "center" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: "#fff", fontSize: 14 }}>{(r.body && (r.body.type || r.body.event)) || "event"} · {new Date(r.at).toLocaleString("en-GB")}</div>
                <div style={C.muted}>Trading day {d.plan && d.plan.meta && d.plan.meta.date ? d.plan.meta.date : "not given"} · gross sales {d.gross_sales != null ? gbp(d.gross_sales) : "not given"}</div>
              </div>
              <b style={{ color: lines.length ? "#10b981" : "#f59e0b", whiteSpace: "nowrap", fontSize: 13 }}>{lines.length ? `${lines.length} sales lines` : "No sales lines"}</b>
            </div>
            {open === r.k && <>
              {lines.length > 0 && <div style={{ overflowX: "auto", margin: "8px 0" }}><table style={{ borderCollapse: "collapse", minWidth: "100%" }}><thead><tr>{keys.map((k) => <th key={k} style={C.th}>{k}</th>)}</tr></thead><tbody>
                {lines.map((l, i) => <tr key={i}>{keys.map((k) => <td key={k} style={C.td}>{l && l[k] != null ? (typeof l[k] === "object" ? JSON.stringify(l[k]) : String(l[k])) : ""}</td>)}</tr>)}
              </tbody></table></div>}
              <pre style={{ background: "#0d0c22", color: "#dde6f5", fontSize: 11, padding: 10, borderRadius: 8, overflowX: "auto", maxHeight: 320, margin: "8px 0" }}>{txt}</pre>
              <button style={{ ...ghost, minHeight: 40 }} onClick={() => copy(txt)}>Copy raw data</button>
            </>}
          </div>
        );
      })}
    </div>
  );
}

// ── Overview ────────────────────────────────────────────────────────────────
function Overview({ db, items, meta, bar, go }) {
  const [tk, setTk] = useState({});
  useEffect(() => sub(db, "cic/takings", (v) => setTk(v || {})), [db]);
  const today = todayKey(); const ws = weekStart(today);
  const sum = (a, b) => Object.values(tk).filter((e) => e.date >= a && e.date <= b).reduce((x, e) => x + (+e.total || 0), 0);
  const thisWeek = sum(ws, addDays(ws, 6)); const lastWeek = sum(addDays(ws, -7), addDays(ws, -1));
  const todayIn = !!tk[today];
  const varWeek = Object.values(tk).filter((e) => e.date >= ws && e.date <= addDays(ws, 6) && e.till && e.till.variance).reduce((x, e) => x + e.till.variance, 0);
  const list = Object.entries(items).map(([id, v]) => ({ ...v, id }));
  const low = list.filter(isLow).sort((a, b) => a.name.localeCompare(b.name));
  const age = meta && meta.lastCountAt ? daysAgo(meta.lastCountAt) : null;
  const tasks = bar && bar.tasks ? Object.entries(bar.tasks).map(([id, t]) => ({ ...t, id })) : [];
  const doneWk = (t) => Object.values(t.log || {}).some((e) => e.weekKey === ws);
  const lastEntry = Object.values(tk).sort((a, b) => b.date.localeCompare(a.date))[0];
  return (
    <div>
      <div style={C.card}>
        <div style={C.label}>Takings this week (Mon to Sun)</div>
        <div style={{ fontFamily: "Barlow Condensed, sans-serif", fontSize: 44, fontWeight: 900, color: "#fff", lineHeight: 1 }}>{gbp(thisWeek)}</div>
        <div style={{ ...C.muted, marginTop: 6 }}>Last week {gbp(lastWeek)}{lastEntry ? ` · last entry ${fmtShort(lastEntry.date)}` : ""}</div>
        {Math.abs(varWeek) >= 0.005 && <div style={{ ...C.muted, marginTop: 4, color: "#f59e0b" }}>Till variance this week: {varWeek < 0 ? "-" : "+"}{gbp(Math.abs(varWeek))}</div>}
        {!todayIn && <button style={{ ...ghost, marginTop: 10, minHeight: 42 }} onClick={() => go("Takings")}>Add today's takings</button>}
      </div>

      <div style={{ ...C.card, borderColor: low.length ? "#ef444477" : "#347ebf33" }}>
        <h3 style={C.h}>Stock</h3>
        {list.length === 0 ? <div style={C.muted}>No stock items yet. Add them under Stock.</div> : low.length === 0 ? <div style={{ color: "#10b981", fontSize: 14 }}>Nothing is running low.</div> : (
          <>
            <div style={{ color: "#ef4444", fontWeight: 700, fontSize: 14, marginBottom: 6 }}>{low.length} running low</div>
            {low.map((i) => <div key={i.id} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderTop: "1px solid #ffffff0f", fontSize: 14, color: "#dde6f5" }}><span>{i.name}</span><b style={{ color: "#ef4444" }}>{qtyStr(i.qty)} {i.unit}{(+i.qty || 0) <= 0 ? " (out)" : ""}</b></div>)}
          </>
        )}
        {list.length > 0 && <div style={{ ...C.muted, marginTop: 10, color: age == null || age > 4 ? "#f59e0b" : "#8899bb" }}>{age == null ? "Stock has not been counted yet." : `Last counted ${age === 0 ? "today" : age === 1 ? "yesterday" : age + " days ago"} by ${meta.lastCountBy}.${age > 4 ? " Time for a new count." : ""}`}</div>}
        <button style={{ ...ghost, marginTop: 10, minHeight: 42 }} onClick={() => go("Stock")}>Open stock</button>
      </div>

      {tasks.length > 0 && <div style={C.card}>
        <h3 style={C.h}>This week's bar admin</h3>
        {tasks.map((t) => <div key={t.id} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid #ffffff0f", fontSize: 14, color: "#dde6f5" }}><span>{t.name}</span><b style={{ color: doneWk(t) ? "#10b981" : "#f59e0b" }}>{doneWk(t) ? "Done" : "To do"}</b></div>)}
        <button style={{ ...ghost, marginTop: 10, minHeight: 42 }} onClick={() => go("Bar admin")}>Open bar admin</button>
      </div>}
    </div>
  );
}

// ── Bar tab ─────────────────────────────────────────────────────────────────
export default function Bar({ db, user, role }) {
  const [sec, setSec] = useState("Overview");
  const [items, setItems] = useState({});
  const [meta, setMeta] = useState(null);
  const [bar, setBar] = useState(null);
  useEffect(() => { const u = [sub(db, "cic/stock/items", (v) => setItems(v || {})), sub(db, "cic/stock/meta", (v) => setMeta(v)), sub(db, "cic/baradmin", (v) => setBar(v || {}))]; return () => u.forEach((f) => f()); }, [db]);
  const secs = ["Overview", "Takings", "Stock", "Bar admin"];
  const lowN = Object.values(items).filter(isLow).length;
  return (
    <div style={wrap}>
      <h2 style={{ ...C.h, fontSize: 24, margin: "0 0 12px" }}>Bar</h2>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 12 }}>
        {secs.map((x) => <button key={x} onClick={() => setSec(x)} style={{ ...ghost, flexShrink: 0, minHeight: 40, borderRadius: 20, padding: "6px 16px", whiteSpace: "nowrap", ...(sec === x ? { background: "#347ebf", color: "#fff", border: "1px solid #347ebf" } : {}) }}>{x}{x === "Stock" && lowN ? ` (${lowN} low)` : ""}</button>)}
      </div>
      {sec === "Overview" && <Overview db={db} items={items} meta={meta} bar={bar} go={setSec} />}
      {sec === "Takings" && <Takings db={db} user={user} role={role} />}
      {sec === "Stock" && <Stock db={db} user={user} role={role} items={items} meta={meta} />}
      {sec === "Bar admin" && <BarAdmin db={db} user={user} role={role} data={bar} />}
    </div>
  );
}
