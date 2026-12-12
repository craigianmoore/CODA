// Server-only CODA session. The browser holds an httpOnly, signed cookie; the
// data gateway (/api/data) trusts ONLY this cookie, never anything the page says
// about who it is. Every request re-checks the person against live settings, so
// removing an admin or changing a PIN signs them out immediately.
import { createHmac, timingSafeEqual, scryptSync, randomBytes } from "node:crypto";
import { sendLockoutAlert } from "../admin/alerts";
import { LOCK_MS, checkLock, recordFailure, recordSuccess, waitText } from "./lockout";
import { logActivity } from "../admin/activityLog";
import { adminClient, kvGet, kvSet, loadPrivateSettings, norm, supportKey, publicAdmin, ipBlocked, ipFail } from "../admin/server";

export const SESSION_COOKIE = "coda_session";
const SESSION_MS = 12 * 60 * 60 * 1000;

function secret() {
  if (process.env.CODA_SESSION_SECRET) return process.env.CODA_SESSION_SECRET;
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return base ? createHmac("sha256", base).update("coda-session-v1").digest("hex") : "";
}
const b64 = (s) => Buffer.from(s).toString("base64url");
const mac = (s) => createHmac("sha256", secret()).update(s).digest("base64url");
const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const tag = (s) => createHmac("sha256", secret()).update("tag:" + s).digest("hex").slice(0, 20);

function sign(payload) { const body = b64(JSON.stringify(payload)); return body + "." + mac(body); }
function read(token) {
  if (!token || !secret()) return null;
  const [body, sig] = String(token).split(".");
  if (!body || !sig || !safeEq(sig, mac(body))) return null;
  try { const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); return p && p.exp > Date.now() ? p : null; } catch { return null; }
}

export const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: SESSION_MS / 1000 });

// ---- CET PINs (hashed; never readable by the browser) ---------------------
export const CET_PIN_RE = /^\d{6}$/;
export function hashPin(pin) { const salt = randomBytes(16).toString("hex"); return { salt, hash: scryptSync(String(pin), salt, 32).toString("hex") }; }
function pinOk(pin, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  return safeEq(scryptSync(String(pin), rec.salt, 32).toString("hex"), rec.hash);
}
export async function loadCetPins(sb) { const raw = (await kvGet(sb, "cetPins")) || {}; return raw.byCetId && typeof raw.byCetId === "object" ? raw.byCetId : {}; }
export async function saveCetPins(sb, byCetId) { await kvSet(sb, "cetPins", { byCetId }); }
export const randomPin = () => String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));

// CET sign-in: id + 6-digit PIN, with a lockout shared with the admin one.
export async function authenticateCet(cetId, pin, ip) {
  const sb = adminClient();
  const id = String(cetId || "");
  if (!id || !pin) return { error: "Select your name and enter your PIN.", status: 400 };
  const key = "cet:" + id;
  if (await ipBlocked(sb, ip)) { await logActivity(sb, { who: "CET " + id, role: "cet", action: "Sign-in blocked (network)", ok: false, ip }); return { error: "Too many attempts from this network. Try again later.", status: 429 }; }
  const locks = (await kvGet(sb, "adminLockouts")) || {};
  const lock = locks[key];
  const held = checkLock(lock, ip);
  if (held) { await logActivity(sb, { who: "CET " + id, role: "cet", action: held.scope === "delay" ? "Sign-in slowed (wrong PINs)" : "Sign-in blocked (locked)", ok: false, ip }); return { error: waitText(held), status: 429, lockedUntil: held.until }; }
  const pins = await loadCetPins(sb);
  const { data: cetRow } = await sb.from("cets").select("id,data").eq("id", id).maybeSingle();
  const live = cetRow && !(cetRow.data && cetRow.data.deletedAt);
  if (!live || !pinOk(pin, pins[id])) {
    const r = recordFailure(lock, ip);
    await kvSet(sb, "adminLockouts", { ...locks, [key]: r.entry });
    await ipFail(sb, ip);
    await logActivity(sb, { who: String((cetRow && cetRow.data && cetRow.data.name) || "CET " + id), role: "cet", action: r.locked ? (r.locked === "account" ? "Locked out (many wrong PINs, many addresses)" : "Locked out (5 wrong PINs from one address)") : "Wrong PIN", ok: false, ip });
    if (r.locked && live) {
      try {
        const st = await loadPrivateSettings(sb);
        const mfs = [...new Set([...(cetRow.data.memberFederations || []), ...(cetRow.data.memberFederation ? [cetRow.data.memberFederation] : [])])];
        await sendLockoutAlert({ what: "CET", who: String(cetRow.data.name || cetId), mfs, admins: st.admins, ip, minutes: LOCK_MS / 60000 });
      } catch {}
    }
    return { error: "Incorrect name or PIN.", status: 401, ...(r.until > Date.now() ? { lockedUntil: r.until } : {}) };
  }
  if (lock) { const cleared = recordSuccess(lock, ip); if (JSON.stringify(cleared) !== JSON.stringify(lock)) await kvSet(sb, "adminLockouts", { ...locks, [key]: cleared }); }
  await logActivity(sb, { who: String(cetRow.data.name || id), role: "cet", action: "CET sign-in", ip });
  return { cet: { id, name: String(cetRow.data.name || "") }, pinTag: tag("cetpin:" + pins[id].hash) };
}

export function makeAdminToken(admin) {
  return sign({ k: "admin", n: norm(admin.name), s: !!admin.support, v: tag("pin:" + (admin.support ? supportKey() : admin.pin)), exp: Date.now() + SESSION_MS });
}
export function makeCetToken(cet, pinTag) { return sign({ k: "cet", id: cet.id, v: pinTag, exp: Date.now() + SESSION_MS }); }

// Resolves the caller from the cookie, re-validated against live data.
// Returns { kind:"admin", admin } | { kind:"cet", cet } | null. Never trusts the token's own claims about role.
export async function getSession(request) {
  const tok = read(request.cookies.get(SESSION_COOKIE)?.value);
  if (!tok) return null;
  try {
    const sb = adminClient();
    if (tok.k === "admin") {
      if (tok.s) {
        if (!supportKey() || tok.v !== tag("pin:" + supportKey())) return null;
        return { kind: "admin", admin: { name: "Support Access", role: "master", support: true } };
      }
      const settings = await loadPrivateSettings(sb);
      const me = settings.admins.find((a) => norm(a.name) === tok.n);
      if (!me || !me.pin || tok.v !== tag("pin:" + me.pin)) return null;
      const { pin, ...pub } = me;
      return { kind: "admin", admin: pub };
    }
    if (tok.k === "cet") {
      const pins = await loadCetPins(sb);
      if (!pins[tok.id] || tok.v !== tag("cetpin:" + pins[tok.id].hash)) return null;
      const { data: row } = await sb.from("cets").select("id,data").eq("id", tok.id).maybeSingle();
      if (!row || (row.data && row.data.deletedAt)) return null;
      return { kind: "cet", cet: { id: row.id, name: String(row.data.name || "") } };
    }
  } catch { return null; }
  return null;
}

// What the page may know about itself (same shape the app already stores).
export function describeSession(s) {
  if (!s) return null;
  if (s.kind === "cet") return { kind: "cet", cetId: s.cet.id, name: s.cet.name };
  return { kind: "admin", ...publicAdmin(s.admin) };
}
