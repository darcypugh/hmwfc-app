import { onValue, ref as dbRef } from "firebase/database";

// Shared look and helpers for the CIC modules that live outside CicSection.jsx
export const C = {
  input: { background: "#0d0c22", border: "1px solid #347ebf44", borderRadius: 6, color: "#fff", padding: "7px 10px", fontSize: 13, width: "100%", fontFamily: "Barlow, sans-serif", outline: "none", boxSizing: "border-box" },
  label: { fontSize: 11, color: "#8899bb", fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", display: "block", marginBottom: 4 },
  btn: { border: "none", borderRadius: 7, padding: "8px 16px", fontFamily: "Barlow Condensed, sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 1, cursor: "pointer" },
  card: { background: "#191740", border: "1px solid #347ebf33", borderRadius: 12, padding: 16, marginBottom: 16 },
  h: { fontFamily: "Barlow Condensed, sans-serif", fontSize: 18, fontWeight: 900, color: "#fff", margin: "0 0 10px" },
  muted: { fontSize: 12, color: "#8899bb", lineHeight: 1.5 },
  th: { textAlign: "left", fontSize: 11, color: "#8899bb", letterSpacing: 1, padding: "6px 8px", borderBottom: "1px solid #ffffff14" },
  td: { fontSize: 13, color: "#dde6f5", padding: "6px 8px", borderBottom: "1px solid #ffffff08" },
};
export const primary = { ...C.btn, background: "#347ebf", color: "#fff" };
export const ghost = { ...C.btn, background: "#ffffff11", color: "#aabbcc", border: "1px solid #ffffff15" };
export const danger = { ...C.btn, background: "#ef444422", color: "#ef4444", border: "1px solid #ef444444" };
export const big = { ...primary, width: "100%", minHeight: 50, fontSize: 16, borderRadius: 12 };
export const bigGhost = { ...ghost, width: "100%", minHeight: 48, fontSize: 15, borderRadius: 12 };
export const wrap = { maxWidth: 560, margin: "0 auto" };
export const inp = { ...C.input, minHeight: 46, fontSize: 16, minWidth: 0, WebkitAppearance: "none" };

export const uid = () => Math.random().toString(36).slice(2, 10);
export const sub = (db, path, cb) => onValue(dbRef(db, path), (s) => cb(s.val()), () => cb(null));
export const gbp = (n) => "£" + (Number(n) || 0).toFixed(2);

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n) => String(n).padStart(2, "0");
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
export const todayKey = () => dayKey(new Date());
export const addDays = (k, n) => { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); };
export const weekStart = (k) => { const d = parseDay(k); const back = (d.getDay() + 6) % 7; d.setDate(d.getDate() - back); return dayKey(d); }; // Monday
export const fmtDay = (k) => { if (!k) return ""; const d = parseDay(k); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
export const fmtShort = (k) => { if (!k) return ""; const d = parseDay(k); return `${d.getDate()} ${MON[d.getMonth()]}`; };
export const monthLabel = (ym) => { const [y, m] = ym.split("-").map(Number); return `${MON[m - 1]} ${y}`; };

export const prettyName = (email) => !email ? "" : email.split("@")[0].split(/[._-]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
export const whoName = (u) => (u && (u.displayName || "").trim()) || prettyName(u && u.email);

export async function uploadFile(file, folder, id) {
  const { getStorage, ref: sRef, uploadBytes, getDownloadURL } = await import("firebase/storage");
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_");
  const path = `${folder}/${id}/${Date.now()}_${safe}`;
  const r = sRef(getStorage(), path);
  await uploadBytes(r, file, { contentType: file.type || undefined });
  return { url: await getDownloadURL(r), name: file.name, path };
}
export async function deleteFile(path) {
  try { const { getStorage, ref: sRef, deleteObject } = await import("firebase/storage"); await deleteObject(sRef(getStorage(), path)); } catch (e) { /* already gone */ }
}
