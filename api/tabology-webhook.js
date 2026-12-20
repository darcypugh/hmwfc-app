// api/tabology-webhook.js
// Receives Tabology "cash up" webhooks and turns them into bar takings.
// Setup: in Tabology Back Office > Setup > Integrations > Webhooks, set the Endpoint URL to
//   https://<your site>/api/tabology-webhook
// and add the signing secret to Vercel as TABOLOGY_WEBHOOK_SECRET. Optional: TABOLOGY_AUTO=true
// writes takings straight in. Without it, each cash up waits for someone to confirm it in Bar > Takings.

import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";
import { verifySignature, parseCashup } from "./_tabology-lib.js";

if (!getApps().length) {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  initializeApp({ credential: cert(serviceAccount), databaseURL: "https://wells-app-6d7c6-default-rtdb.firebaseio.com" });
}
const db = getDatabase();

async function getRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

function weekStart(dayKey) {
  const d = new Date(`${dayKey}T12:00:00Z`); const back = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const raw = await getRawBody(req);
  if (!verifySignature(raw, req.headers["signature"], process.env.TABOLOGY_WEBHOOK_SECRET)) {
    return res.status(401).json({ error: "Bad signature" });
  }
  let body;
  try { body = JSON.parse(raw.toString("utf8")); } catch { return res.status(400).json({ error: "Bad JSON" }); }

  try {
    // Keep what Tabology sent, so we can check the real field names and units.
    await db.ref("cic/tabology/log").push({ at: Date.now(), body });
    const c = parseCashup(body);
    if (!/cash/i.test(c.event) || !c.day || c.suggested == null) return res.status(200).json({ ok: true, ignored: true });

    const rec = { ...c, status: "pending", receivedAt: Date.now() };
    const auto = process.env.TABOLOGY_AUTO === "true";
    if (auto) {
      const existing = (await db.ref(`cic/takings/${c.day}`).once("value")).val();
      if (existing) { rec.status = "clash"; }
      else {
        await db.ref(`cic/takings/${c.day}`).set({ date: c.day, total: c.suggested, note: "From the till (Tabology cash up)", byEmail: "tabology", byName: "Tabology", createdAt: Date.now(), till: { gross: c.gross, cash: c.cash, card: c.card, variance: c.variance, net: c.net, vat: c.vat } });
        rec.status = "done";
        const ws = weekStart(c.day);
        const logs = (await db.ref("cic/baradmin/tasks/z-reading/log").once("value")).val() || {};
        if (!Object.values(logs).some((e) => e.weekKey === ws)) await db.ref("cic/baradmin/tasks/z-reading/log").push({ weekKey: ws, date: c.day, note: "Automatic, from the cash up", amount: c.gross != null ? c.gross : c.suggested, byName: "Tabology", byEmail: "tabology", at: Date.now() });
      }
    }
    await db.ref(`cic/tabology/cashups/${c.id.replace(/[.#$/\[\]]/g, "_")}`).set(rec);
    return res.status(200).json({ ok: true, status: rec.status });
  } catch (e) {
    console.error("tabology-webhook", e);
    return res.status(500).json({ error: "Failed" });
  }
}

export const config = { api: { bodyParser: false } };
