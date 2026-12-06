// Server-only admin auth for CODA. This is the single place that ever sees admin
// PINs: they live in kv_settings under the key "adminSettings", which the public
// (anon) key can neither read nor write (see the 2026-11-13 migration). The
// browser only gets a PIN-free "directory" and asks the server to check a PIN.
import { createClient } from "@supabase/supabase-js";
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { logActivity } from "./activityLog";
import { sendLockoutAlert } from "./alerts";

export const clientIp = (request) => (request && request.headers && (request.headers.get("x-forwarded-for") || "").split(",")[0].trim()) || "";

export const LOCK_THRESHOLD = 3;
export const LOCK_MS = 30 * 60 * 1000;

let _client = null;
export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    const e = new Error("Admin sign-in is not configured (SUPABASE_SERVICE_ROLE_KEY missing).");
    e.code = "NOT_CONFIGURED";
    throw e;
  }
  if (!_client) _client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return _client;
}

export async function kvGet(sb, key) {
  const { data, error } = await sb.from("kv_settings").select("data").eq("key", key).maybeSingle();
  if (error) throw new Error("kv read failed: " + error.message);
  return data ? data.data : null;
}
export async function kvSet(sb, key, value) {
  const { error } = await sb.from("kv_settings").upsert({ key, data: value, updated_at: new Date().toISOString() });
  if (error) throw new Error("kv write failed: " + error.message);
}

// ---- PIN hashing (salted scrypt). Plain-text PINs from older installs are still
// accepted once, then upgraded to hashes automatically on the next successful sign-in.
const eqSafe = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
export function hashPin(pin) { const salt = randomBytes(16).toString("hex"); return { salt, hash: scryptSync(String(pin), salt, 32).toString("hex") }; }
function pinMatches(a, p) {
  if (!a || !a.pin) return false;
  if (a.pinFmt === "s1") return eqSafe(scryptSync(String(p), a.pinSalt || "", 32).toString("hex"), a.pin);
  return eqSafe(a.pin, p);
}
export const PIN_LEN = 6;

// ---- Per-network-address rate limit, on top of the per-account lockout.
const IP_MAX = 20, IP_WINDOW_MS = 60 * 60 * 1000;
export async function ipBlocked(sb, ip) {
  if (!ip) return false;
  const e = ((await kvGet(sb, "ipLimits")) || {})[ip];
  return !!(e && e.until > Date.now());
}
export async function ipFail(sb, ip) {
  if (!ip) return;
  const now = Date.now();
  const all = (await kvGet(sb, "ipLimits")) || {};
  const live = Object.fromEntries(Object.entries(all).filter(([, v]) => (v.until || 0) > now || now - (v.start || 0) < IP_WINDOW_MS));
  const cur = live[ip] && now - (live[ip].start || 0) < IP_WINDOW_MS ? live[ip] : { count: 0, start: now };
  cur.count += 1;
  if (cur.count >= IP_MAX) cur.until = now + IP_WINDOW_MS;
  live[ip] = cur;
  await kvSet(sb, "ipLimits", live);
}

export const norm = (s) => String(s || "").trim().toLowerCase();
export function roleOf(a) {
  if (!a) return "master";
  if (a.role === "mf" || a.role === "lead") return "lead";
  if (["coordinator", "course", "fifa"].includes(a.role)) return a.role;
  return "master";
}
export const supportKey = () => process.env.SUPPORT_ACCESS_KEY || "";

const strs = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

// Canonical, PIN-free shape of one admin (mirrors the client's migrateAdminSettings).
export function cleanAdmin(a) {
  const role = roleOf(a);
  const out = { name: String(a.name || "").trim(), role };
  if (typeof a.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email.trim())) out.email = a.email.trim();
  if (role === "lead" || role === "coordinator") out.memberFederations = strs(a.memberFederations);
  if (role === "course") {
    out.memberFederations = strs(a.memberFederations).length ? strs(a.memberFederations) : (a.memberFederation ? [String(a.memberFederation)] : []);
    out.assignedCourseNumbers = strs(a.assignedCourseNumbers);
    // Federations where this Course Admin has MF Coordinator-level access (all courses).
    out.coordinatorMfs = strs(a.coordinatorMfs).filter((k) => out.memberFederations.includes(k));
  }
  if ((role === "lead" || role === "coordinator" || role === "course") && a.fifaMentoring === true) out.fifaMentoring = true;
  return out;
}

// First-run only: when no adminSettings row exists yet. CODA_BOOTSTRAP_ADMIN_NAME /
// CODA_BOOTSTRAP_ADMIN_PIN (Vercel env) seed the first Full Admin. There is NO built-in
// default admin: if those are not set, nobody can sign in until they are.
function seedSettings() {
  const name = process.env.CODA_BOOTSTRAP_ADMIN_NAME;
  const pin = process.env.CODA_BOOTSTRAP_ADMIN_PIN;
  if (!name || !pin) return { admins: [], maxAdmins: 2, sessionHostName: "" };
  return { admins: [{ name, pin, role: "master" }], maxAdmins: 2, sessionHostName: name };
}

// The private settings, normalised. `pin` is kept here and nowhere else.
export async function loadPrivateSettings(sb) {
  const raw = (await kvGet(sb, "adminSettings")) || seedSettings();
  const admins = (Array.isArray(raw.admins) ? raw.admins : [])
    .map((a) => (typeof a === "string" ? { name: a, pin: String(raw.pin || ""), role: "master" } : a))
    .filter((a) => a && a.name)
    .map((a) => {
      const base = { ...cleanAdmin(a), pin: String(a.pin || "") };
      if (a.pinFmt === "s1") return { ...base, pinFmt: "s1", pinSalt: String(a.pinSalt || ""), pinLen: Number(a.pinLen) || 4 };
      return { ...base, pinLen: base.pin.length };
    });
  return {
    admins,
    maxAdmins: raw.maxAdmins || 2,
    maxCourseAdminsPerMf: raw.maxCourseAdminsPerMf || 4,
    mfSlots: raw.mfSlots && typeof raw.mfSlots === "object" ? raw.mfSlots : {},
    sessionHostName: raw.sessionHostName || (admins[0] && admins[0].name) || "",
  };
}

// What the browser is allowed to see: everything except PINs.
export function toDirectory(settings) {
  return { ...settings, admins: settings.admins.map(({ pin, pinSalt, pinFmt, pinLen, ...rest }) => ({ ...rest, ...(pinLen && pinLen < PIN_LEN ? { weakPin: true } : {}) })) };
}

export function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  let oh = "";
  try { oh = new URL(origin).host; } catch {}
  return oh === request.headers.get("host");
}

// Checks name + PIN (or the Vercel-only support key) and enforces the lockout:
// 3 wrong PINs for a name locks that name for 30 minutes. Returns
// { admin } or { error, status }. `admin` has no PIN except as `pin` for callers
// that need to derive a session tag; never send it to the browser.
export async function authenticate(name, pin, purpose, ip) {
  const sb = adminClient();
  const key = norm(name);
  const p = String(pin || "").trim();
  if (!key || !p) return { error: "Enter your name and PIN.", status: 400 };

  if (await ipBlocked(sb, ip)) { await logActivity(sb, { who: String(name).trim(), action: "Sign-in blocked (network)", detail: purpose || "", ok: false, ip }); return { error: "Too many attempts from this network. Try again later.", status: 429 }; }
  const locks = (await kvGet(sb, "adminLockouts")) || {};
  const lock = locks[key];
  if (lock && lock.lockedUntil > Date.now()) {
    const mins = Math.ceil((lock.lockedUntil - Date.now()) / 60000);
    await logActivity(sb, { who: String(name).trim(), action: "Sign-in blocked (locked)", detail: purpose || "", ok: false, ip });
    return { error: `Too many incorrect attempts. Locked for ${mins} more minute${mins === 1 ? "" : "s"}.`, status: 429, lockedUntil: lock.lockedUntil };
  }

  let admin = null;
  const sk = supportKey();
  if (sk && eqSafe(p, sk)) {
    admin = { name: String(name).trim() || "Support Access", role: "master", support: true, pin: p };
  } else {
    const settings = await loadPrivateSettings(sb);
    const hit = settings.admins.find((a) => norm(a.name) === key && pinMatches(a, p));
    if (hit) {
      admin = hit;
      // Upgrade every plain-text PIN to a salted hash (one-time, on the first successful sign-in after this release).
      if (settings.admins.some((a) => a.pinFmt !== "s1" && a.pin)) {
        const raw = (await kvGet(sb, "adminSettings")) || {};
        const upgraded = settings.admins.map((a) => {
          if (a.pinFmt === "s1" || !a.pin) return a;
          const h = hashPin(a.pin);
          return { ...a, pin: h.hash, pinSalt: h.salt, pinFmt: "s1", pinLen: a.pin.length };
        });
        await kvSet(sb, "adminSettings", { ...raw, admins: upgraded, maxAdmins: settings.maxAdmins, maxCourseAdminsPerMf: settings.maxCourseAdminsPerMf, mfSlots: settings.mfSlots, sessionHostName: settings.sessionHostName });
        admin = upgraded.find((a) => norm(a.name) === key);
      }
    }
  }

  if (!admin) {
    const failCount = (lock?.failCount || 0) + 1;
    const next = failCount >= LOCK_THRESHOLD ? { failCount: 0, lockedUntil: Date.now() + LOCK_MS } : { failCount, lockedUntil: lock?.lockedUntil || 0 };
    await kvSet(sb, "adminLockouts", { ...locks, [key]: next });
    await ipFail(sb, ip);
    await logActivity(sb, { who: String(name).trim(), action: failCount >= LOCK_THRESHOLD ? "Locked out (3 wrong PINs)" : "Wrong PIN", detail: purpose || "", ok: false, ip });
    if (failCount >= LOCK_THRESHOLD) {
      try {
        const st = await loadPrivateSettings(sb);
        const who = st.admins.find((a) => norm(a.name) === key);
        await sendLockoutAlert({ what: "Admin", who: String(name).trim(), mfs: who ? (who.memberFederations || []) : [], admins: st.admins, ip, minutes: LOCK_MS / 60000 });
      } catch {}
    }
    return { error: "Incorrect name or PIN.", status: 401, ...(next.lockedUntil > Date.now() ? { lockedUntil: next.lockedUntil } : {}) };
  }
  if (lock && (lock.failCount || lock.lockedUntil)) await kvSet(sb, "adminLockouts", { ...locks, [key]: { failCount: 0, lockedUntil: 0 } });
  if (purpose) await logActivity(sb, { who: admin.name, role: admin.role, action: "Admin sign-in", detail: purpose + (admin.support ? " (support key)" : ""), ip });
  return { admin };
}

// What the browser stores as its sign-in "match" (no PIN).
export function publicAdmin(admin) {
  const { pin, pinSalt, pinFmt, pinLen, support, ...rest } = admin;
  return { ...rest, ...(support ? { support: true } : {}), ...(pinLen && pinLen < PIN_LEN ? { weakPin: true } : {}) };
}

const PIN_RE = /^\d{6}$/;
const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((kk) => [kk, x[kk]])) : x));
const same = (a, b) => stable(a) === stable(b);
const subset = (arr, of) => (arr || []).every((x) => (of || []).includes(x));

// Validates and applies an admin-settings change on behalf of `actor` (already
// authenticated). `proposed` is a PIN-free settings object from the browser;
// `pins` maps lower-cased admin name -> a NEW 6-digit PIN (new admins, PIN
// changes). Existing PINs are never taken from the browser. Returns
// { settings } (private, with PINs) or { error, status }.
export function applySettingsChange(actor, stored, proposed, pins) {
  const bad = (error, status = 400) => ({ error, status });
  if (!proposed || typeof proposed !== "object" || !Array.isArray(proposed.admins)) return bad("Invalid settings.");
  pins = pins && typeof pins === "object" ? pins : {};
  const isMaster = actor.role === "master";
  const actorKey = norm(actor.name);

  const oldBy = new Map(stored.admins.map((a) => [norm(a.name), a]));
  const nextClean = [];
  const seen = new Set();
  for (const raw of proposed.admins) {
    if (!raw || typeof raw !== "object" || !String(raw.name || "").trim()) return bad("Every admin needs a name.");
    const c = cleanAdmin(raw);
    const k = norm(c.name);
    if (seen.has(k)) return bad("Duplicate admin name.");
    seen.add(k);
    nextClean.push(c);
  }
  const nextBy = new Map(nextClean.map((a) => [norm(a.name), a]));

  for (const [k, pin] of Object.entries(pins)) {
    if (!PIN_RE.test(String(pin))) return bad("PINs must be exactly 6 digits.");
    if (!nextBy.has(k)) return bad("PIN supplied for an unknown admin.");
  }

  const strip = ({ pin, ...rest }) => rest;
  const ownMfs = actor.memberFederations || [];
  const mfsOk = (a) => !!a && (a.memberFederations || []).length > 0 && subset(a.memberFederations, ownMfs);
  const lowRole = (a) => !!a && (a.role === "course" || a.role === "coordinator");

  // Admin-by-admin diff.
  for (const k of new Set([...oldBy.keys(), ...nextBy.keys()])) {
    const before = oldBy.get(k) ? strip(oldBy.get(k)) : null;
    const after = nextBy.get(k) || null;
    const pinChanged = Object.prototype.hasOwnProperty.call(pins, k);
    if (before && after && same(before, after) && !pinChanged) continue;
    if (isMaster) {
      if (!before && !pinChanged) return bad("A new admin needs a PIN.");
      continue;
    }
    // Everyone may change their own PIN and nothing else about themselves.
    if (before && after && k === actorKey && same(before, after) && pinChanged) continue;
    // MF Admins manage Course Admins / Coordinators inside their own federation(s).
    if (actor.role === "lead") {
      if (before && !(lowRole(before) && mfsOk(before))) return bad("You don't have permission to change that admin.", 403);
      if (after && !(lowRole(after) && mfsOk(after))) return bad("You can only manage Course Admins and Coordinators in your own federation.", 403);
      if ((before && before.fifaMentoring) || (after && after.fifaMentoring)) return bad("Only a Full Admin can change FIFA CE access.", 403);
      if (before && after && pinChanged) return bad("Only a Full Admin can change another admin's PIN.", 403);
      if (!before && !pinChanged) return bad("A new admin needs a PIN.");
      continue;
    }
    // MF Coordinators may set which courses an existing Course Admin in their own
    // federation can reach (selected courses / all courses) - nothing else.
    if (actor.role === "coordinator") {
      if (!before || !after || pinChanged) return bad("You don't have permission to change that admin.", 403);
      if (before.role !== "course" || after.role !== "course" || !mfsOk(before) || !mfsOk(after)) return bad("You can only change course access for Course Admins in your own federation.", 403);
      const noAccess = ({ memberFederations, assignedCourseNumbers, coordinatorMfs, ...rest }) => rest;
      if (!same(noAccess(before), noAccess(after))) return bad("You can only change course access for Course Admins.", 403);
      continue;
    }
    return bad("You don't have permission to change admin settings.", 403);
  }

  // Everything that is not the admin list.
  const topKeys = new Set([...Object.keys(stored), ...Object.keys(proposed)]);
  topKeys.delete("admins");
  for (const key of topKeys) {
    if (same(stored[key], proposed[key])) continue;
    if (isMaster) continue;
    if (key === "mfSlots" && actor.role === "lead") {
      const a = stored.mfSlots || {}, b = proposed.mfSlots || {};
      for (const mf of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!same(a[mf], b[mf]) && !ownMfs.includes(mf)) return bad("You can only change slots for your own Member Federation.", 403);
      }
      continue;
    }
    return bad("Only a Full Admin can change that setting.", 403);
  }

  if (!nextClean.some((a) => a.role === "master")) return bad("There must always be at least one Full Admin.");
  const maxAdmins = proposed.maxAdmins || stored.maxAdmins;
  if (nextClean.length > Math.max(maxAdmins, stored.admins.length)) return bad("That would exceed the maximum number of admins.");

  const admins = nextClean.map((c) => {
    const k = norm(c.name);
    if (pinChanged(pins, k)) { const h = hashPin(pins[k]); return { ...c, pin: h.hash, pinSalt: h.salt, pinFmt: "s1", pinLen: PIN_LEN }; }
    const o = oldBy.get(k);
    return o ? { ...c, pin: o.pin, ...(o.pinFmt ? { pinSalt: o.pinSalt, pinFmt: o.pinFmt, pinLen: o.pinLen } : { pinLen: o.pinLen }) } : { ...c, pin: "" };
  });
  if (admins.some((a) => !a.pin)) return bad("A new admin needs a PIN.");

  const settings = {
    admins,
    maxAdmins: proposed.maxAdmins || stored.maxAdmins,
    maxCourseAdminsPerMf: proposed.maxCourseAdminsPerMf || stored.maxCourseAdminsPerMf,
    mfSlots: proposed.mfSlots && typeof proposed.mfSlots === "object" ? proposed.mfSlots : stored.mfSlots,
    sessionHostName: proposed.sessionHostName || stored.sessionHostName,
  };
  return { settings };
}
function pinChanged(pins, k) {
  return Object.prototype.hasOwnProperty.call(pins, k);
}
