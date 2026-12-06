// ---------- server pentru userii cu email + parolă ----------
// Citește tabelele prin contul tehnic (foseptice) și trimite fiecărui user doar ce are voie.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseGrid, finalize } from "./lib/parse.mjs";

const ENV = k => process.env[k] || "";
const ADMINS = (ENV("ADMIN_EMAILS") || "andrei.tatar@feco.ro")
  .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
const FOLDER = ENV("DRIVE_FOLDER") || "15lOp3gsytkVLPAi1cQN_GzNepzfU6AtQ";
const EXTRA  = (ENV("DRIVE_EXTRA") || "1PLQ96R0xNR3bXU0N6wjGH1KOl-BID4X1Cj3qtNZew7I").split(",").map(s=>s.trim()).filter(Boolean);
const FIELDS = "sheets(properties(sheetId,title),data(rowData(values(formattedValue,effectiveValue,effectiveFormat/backgroundColor))))";
const GREEN = { red: 182/255, green: 215/255, blue: 168/255 };
const WHITE = { red: 1, green: 1, blue: 1 };
const SNAP_TTL = 4 * 60 * 1000;

const store = () => getStore({ name: "harta", consistency: "strong" });
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const bad  = (m, s = 400) => json({ error: m }, s);

// ---------- parole & sesiuni ----------
const hashPw = (pw, salt) => crypto.pbkdf2Sync(pw, salt, 120000, 32, "sha256").toString("hex");
const b64u  = b => Buffer.from(b).toString("base64url");
const secret = () => ENV("APP_SECRET") || "dev-secret-change-me";
function sign(payload) {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), p = b64u(JSON.stringify(payload));
  const s = crypto.createHmac("sha256", secret()).update(h + "." + p).digest("base64url");
  return h + "." + p + "." + s;
}
function verify(tok) {
  if (!tok || tok.split(".").length !== 3) return null;
  const [h, p, s] = tok.split(".");
  const exp = crypto.createHmac("sha256", secret()).update(h + "." + p).digest("base64url");
  if (!crypto.timingSafeEqual(Buffer.from(s), Buffer.from(exp))) return null;
  let d; try { d = JSON.parse(Buffer.from(p, "base64url").toString()) } catch (e) { return null }
  if (!d.exp || d.exp < Date.now()) return null;
  return d;
}

// ---------- drepturi ----------
const DEF_PERMS = { months: "cur2", scope: "undelivered", values: "undelivered", source: false, zone: "AB", contact: true, routes: false, mark: true };
function monthKey(back) { const d = new Date(); const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)); return x.getUTCFullYear() + "-" + String(x.getUTCMonth() + 1).padStart(2, "0") }
function allowedMonths(p) { if (p.months === "all") return null; return p.months === "cur" ? [monthKey(0)] : [monthKey(0), monthKey(1)] }
function applyPerms(orders, p) {
  const mm = allowedMonths(p);
  let L = orders.filter(o => (!mm || mm.indexOf(o.m) >= 0) && (p.zone === "AB" || o.z === p.zone));
  if (p.scope === "undelivered") L = L.filter(o => !o.g);
  return L.map(o => {
    const r = { id: o.id, k: o.k, d: o.d, p: o.p, c: o.c, z: o.z, g: o.g, m: o.m, j: o.j, x: o.x, y: o.y, loc: o.loc, f: o.f, sid: o.sid, st: o.st, r: o.r, w: o.w, cc: o.cc };
    r.t = (p.values === "none" || (p.values === "undelivered" && o.g)) ? 0 : o.t;
    r.pay = "–";
    r.ch = p.source ? o.ch : "–";
    if (p.contact) { r.tel = o.tel || ""; r.addr = o.addr || "" }
    return r;
  });
}

// ---------- Google prin contul tehnic ----------
let TOK = null, TOKEXP = 0;
async function gtoken() {
  if (TOK && Date.now() < TOKEXP - 60000) return TOK;
  const body = new URLSearchParams({ client_id: ENV("GOOGLE_CLIENT_ID"), client_secret: ENV("GOOGLE_CLIENT_SECRET"), refresh_token: ENV("GOOGLE_REFRESH_TOKEN"), grant_type: "refresh_token" });
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("Contul tehnic Google nu mai are acces: " + (j.error_description || j.error || r.status));
  TOK = j.access_token; TOKEXP = Date.now() + (j.expires_in || 3600) * 1000;
  return TOK;
}
async function gapi(url, opts = {}) {
  const t = await gtoken();
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: "Bearer " + t, "content-type": "application/json" } });
  if (!r.ok) { let m = ""; try { m = (await r.json()).error.message } catch (e) {} throw new Error("Google " + r.status + (m ? ": " + m : "")) }
  return r.json();
}
const MONN=["ianuarie","februarie","martie","aprilie","mai","iunie","iulie","august","septembrie","octombrie","noiembrie","decembrie"];
async function listFiles() {
  const q = encodeURIComponent(`'${FOLDER}' in parents and trashed=false and mimeType='application/vnd.google-apps.spreadsheet'`);
  const j = await gapi(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&pageSize=200&orderBy=modifiedTime`);
  const files = (j.files || []).filter(f => /comenzi/i.test(f.name) && !/^copie/i.test(f.name)).map(f => ({ id: f.id, name: f.name, mt: f.modifiedTime || "" }));
  for (const id of EXTRA) if (!files.some(f => f.id === id)) files.push({ id, name: "extra", mt: "" });
  return files;
}
// un fișier acoperă o lună dacă numele o spune; fișierele fără lună în nume se citesc mereu
function fileCovers(f, months) {
  if (!months) return true;
  const n = f.name.toLowerCase();
  const hit = MONN.some(m => n.includes(m));
  if (!hit) return true;
  return months.some(mk => {
    const [y, mm] = mk.split("-");
    return n.includes(MONN[+mm - 1]) && (n.includes(y) || !/20\d\d/.test(n));
  });
}
let LOC = null;
function loc() {
  if (LOC) return LOC;
  const here = path.dirname(new URL(import.meta.url).pathname);
  const tries = ["public/loc.json", "loc.json",
    path.join(process.cwd(), "public/loc.json"), path.join(process.cwd(), "loc.json"),
    path.join(here, "loc.json"), path.join(here, "lib/loc.json"),
    path.join(here, "../../public/loc.json"), path.join(here, "../../../public/loc.json")];
  for (const f of tries) { try { LOC = JSON.parse(fs.readFileSync(f, "utf8")); return LOC } catch (e) {} }
  throw new Error("loc.json lipsește din pachetul serverului");
}
// rândurile unui fișier, ținute în cache după data ultimei modificări
const MEM = {};
async function fileRows(f, i) {
  const key = "f_" + f.id + "_" + (f.mt || "x").replace(/[^0-9A-Za-z]/g, "");
  if (MEM[key]) return MEM[key].map(r => ({ ...r, _fi: i }));
  const s = store();
  let cached = null;
  try { cached = await s.get(key, { type: "json" }) } catch (e) {}
  if (cached) { MEM[key] = cached; return cached.map(r => ({ ...r, _fi: i })) }
  const doc = await gapi(`https://sheets.googleapis.com/v4/spreadsheets/${f.id}?includeGridData=true&fields=${encodeURIComponent(FIELDS)}`);
  const rows = parseGrid(doc, i, f.id);
  MEM[key] = rows.map(r => ({ ...r }));            // copie curată: finalize() modifică rândurile primite
  try { await s.setJSON(key, MEM[key]) } catch (e) {}
  return rows;
}
async function ordersFor(months, force) {
  const files = await listFiles();
  const need = files.filter(f => fileCovers(f, months));
  let rows = [];
  for (let i = 0; i < need.length; i++) {
    if (force) { const k = "f_" + need[i].id + "_" + (need[i].mt || "x").replace(/[^0-9A-Za-z]/g, ""); delete MEM[k]; try { await store().delete(k) } catch (e) {} }
    rows = rows.concat(await fileRows(need[i], files.indexOf(need[i])));
  }
  const res = finalize(rows, loc(), null);
  return { t: Date.now(), orders: res.orders };
}
async function dropCache(fileId) {
  for (const k of Object.keys(MEM)) if (k.startsWith("f_" + fileId)) delete MEM[k];
  try { const s = store(); const list = await s.list({ prefix: "f_" + fileId }); for (const b of (list.blobs || [])) await s.delete(b.key) } catch (e) {}
}

// ---------- utilizatori ----------
async function users() { try { return (await store().get("users", { type: "json" })) || {} } catch (e) { return {} } }
async function saveUsers(u) { await store().setJSON("users", u) }
const pub = (e, u) => ({ email: e, name: u.name || "", perms: { ...DEF_PERMS, ...(u.perms || {}) }, created: u.created || 0, last: u.last || 0 });

async function adminEmail(req) {
  const a = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  if (!a.startsWith("g:")) return null;
  const r = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + a.slice(2) } });
  if (!r.ok) return null;
  const j = await r.json().catch(() => ({}));
  const e = String(j.email || "").toLowerCase();
  return ADMINS.indexOf(e) >= 0 ? e : null;
}
function session(req) {
  const a = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  return a.startsWith("g:") ? null : verify(a);
}

// ---------- marcare livrat ----------
async function markOrders(list, value) {
  const byFile = {};
  list.forEach(o => { (byFile[o.f] = byFile[o.f] || []).push(o) });
  let done = 0;
  for (const fid in byFile) {
    const reqs = byFile[fid].map(o => ({
      repeatCell: {
        range: { sheetId: o.sid, startRowIndex: o.r, endRowIndex: o.r + 1, startColumnIndex: 0, endColumnIndex: o.w },
        cell: { userEnteredFormat: { backgroundColor: value ? GREEN : WHITE } },
        fields: "userEnteredFormat.backgroundColor"
      }
    }));
    if (!reqs.length) continue;
    await gapi(`https://sheets.googleapis.com/v4/spreadsheets/${fid}:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: reqs }) });
    done += reqs.length;
  }
  return done;
}

// ---------- rutare ----------
export default async (req) => {
  const url = new URL(req.url);
  const seg = url.pathname.replace(/^.*\/api\/?/, "").replace(/^\/+|\/+$/g, "");
  const method = req.method.toUpperCase();
  try {
    if (seg === "health") return json({ ok: true, admins: ADMINS.length, google: !!ENV("GOOGLE_REFRESH_TOKEN") });

    // verificare tehnică: doar numere, fără date despre comenzi
    if (seg === "selftest") {
      const want = crypto.createHmac("sha256", secret()).update("selftest").digest("hex").slice(0, 24);
      if (url.searchParams.get("k") !== want) return bad("nu", 403);
      const snap = await ordersFor(url.searchParams.get("all") === "1" ? null : allowedMonths(DEF_PERMS), url.searchParams.get("force") === "1");
      const months = {}; snap.orders.forEach(o => { months[o.m] = (months[o.m] || 0) + 1 });
      const noGeo = snap.orders.filter(o => o.x == null).length;
      const files = (await listFiles()).map(f => f.name);
      return json({ orders: snap.orders.length, months, noGeo, files, age: Date.now() - snap.t });
    }

    // --- login cu email + parolă ---
    if (seg === "login" && method === "POST") {
      const b = await req.json().catch(() => ({}));
      const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
      if (!email || !pw) return bad("Completează emailul și parola.");
      const s = store();
      const fkey = "fail_" + Buffer.from(email).toString("base64url");
      let fails = null; try { fails = await s.get(fkey, { type: "json" }) } catch (e) {}
      fails = (fails && fails.t > Date.now() - 15 * 60000) ? fails : { n: 0, t: Date.now() };
      if (fails.n >= 8) return bad("Prea multe încercări. Mai așteaptă 15 minute.", 429);
      const U = await users(), u = U[email];
      const ok = u && u.hash && hashPw(pw, u.salt) === u.hash;
      if (!ok) { fails.n++; fails.t = Date.now(); try { await s.setJSON(fkey, fails) } catch (e) {} return bad("Email sau parolă greșite.", 401) }
      try { await s.delete(fkey) } catch (e) {}
      u.last = Date.now(); U[email] = u; await saveUsers(U);
      const perms = { ...DEF_PERMS, ...(u.perms || {}) };
      return json({ token: sign({ e: email, exp: Date.now() + 30 * 864e5 }), user: { email, name: u.name || "", perms } });
    }

    // --- datele pentru un user cu parolă ---
    if (seg === "orders" && method === "GET") {
      const ses = session(req);
      if (!ses) return bad("Sesiune expirată. Loghează-te din nou.", 401);
      const U = await users(), u = U[ses.e];
      if (!u) return bad("Contul nu mai există.", 401);
      const perms = { ...DEF_PERMS, ...(u.perms || {}) };
      const snap = await ordersFor(allowedMonths(perms), url.searchParams.get("force") === "1");
      return json({ t: snap.t, user: { email: ses.e, name: u.name || "", perms }, orders: applyPerms(snap.orders, perms) });
    }

    // --- bifare livrat de către un user cu parolă ---
    if (seg === "mark" && method === "POST") {
      const ses = session(req);
      if (!ses) return bad("Sesiune expirată.", 401);
      const U = await users(), u = U[ses.e];
      if (!u) return bad("Contul nu mai există.", 401);
      const perms = { ...DEF_PERMS, ...(u.perms || {}) };
      if (!perms.mark) return bad("Contul tău nu are voie să bifeze livrările.", 403);
      const b = await req.json().catch(() => ({}));
      const keys = Array.isArray(b.keys) ? b.keys : [];
      const value = !!b.value;
      const snap = await ordersFor(allowedMonths(perms), false);
      const mine = applyPerms(snap.orders, perms).filter(o => keys.indexOf(o.k) >= 0);
      if (!mine.length) return bad("Comenzile nu au fost găsite.", 404);
      const done = await markOrders(mine, value);
      for (const fid of [...new Set(mine.map(o => o.f))]) await dropCache(fid);
      const fresh = await ordersFor(allowedMonths(perms), false);
      return json({ done, t: fresh.t, orders: applyPerms(fresh.orders, perms) });
    }

    // --- administrare utilizatori (doar conturile Google de admin) ---
    if (seg.startsWith("users")) {
      const who = await adminEmail(req);
      if (!who) return bad("Doar contul de administrator poate gestiona utilizatorii.", 403);
      const U = await users();
      if (method === "GET") return json({ users: Object.keys(U).sort().map(e => pub(e, U[e])), defaults: DEF_PERMS });
      if (method === "POST") {
        const b = await req.json().catch(() => ({}));
        const email = String(b.email || "").trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad("Adresă de email nevalidă.");
        if (ADMINS.indexOf(email) >= 0) return bad("Acest cont intră deja cu Google, nu are nevoie de parolă.");
        const cur = U[email] || { created: Date.now() };
        if (b.password) {
          if (String(b.password).length < 6) return bad("Parola trebuie să aibă cel puțin 6 caractere.");
          cur.salt = crypto.randomBytes(16).toString("hex");
          cur.hash = hashPw(String(b.password), cur.salt);
        } else if (!cur.hash) return bad("Pune o parolă pentru contul nou.");
        if (b.name != null) cur.name = String(b.name).slice(0, 60);
        cur.perms = { ...DEF_PERMS, ...(cur.perms || {}), ...(b.perms || {}) };
        U[email] = cur; await saveUsers(U);
        return json({ user: pub(email, cur) });
      }
      if (method === "DELETE") {
        const email = String(url.searchParams.get("email") || "").trim().toLowerCase();
        if (!U[email]) return bad("Contul nu există.", 404);
        delete U[email]; await saveUsers(U);
        return json({ ok: true });
      }
    }

    return bad("Adresă necunoscută: " + seg, 404);
  } catch (e) {
    return bad(e.message || "Eroare pe server", 500);
  }
};
