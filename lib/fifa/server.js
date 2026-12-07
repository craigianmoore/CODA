// Server-only helpers for the FIFA CE area (admin-only).
// Everything under /api/fifa/* goes through requireFifa(), which re-checks the
// admin's permission against the live adminSettings on every request, so
// removing someone's access (or changing their PIN) takes effect immediately.
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { adminClient, loadPrivateSettings, authenticate, norm, supportKey } from "../admin/server";

export { adminClient };

export const FIFA_COOKIE = "coda_fifa";
export const FIFA_BUCKET = "fifa-mentoring";
// Where a mentee's PDFs live inside the private bucket (owner name is hashed so it is a safe path).
export const docPrefix = (owner, id) => "docs/" + createHash("sha256").update(owner).digest("hex").slice(0, 16) + "/" + id;
const SESSION_MS = 12 * 60 * 60 * 1000;

// Deleted files are moved to a trash folder and kept for 30 days, so a mistaken delete can be
// undone from the Supabase Storage page. Anything older is cleared out the next time a delete happens.
const TRASH = "_trash";
const TRASH_DAYS = 30;

async function listAll(sb, prefix, depth = 0) {
  const { data } = await sb.storage.from(FIFA_BUCKET).list(prefix, { limit: 1000 });
  const out = [];
  for (const e of data || []) {
    const path = prefix + "/" + e.name;
    if (e.id === null && depth < 6) out.push(...(await listAll(sb, path, depth + 1)));
    else if (e.id !== null) out.push(path);
  }
  return out;
}

// Move the given files (those that exist) into the trash. Returns an error message or "".
export async function trashFiles(sb, paths) {
  const stamp = String(Date.now());
  for (const p of paths) {
    const { error } = await sb.storage.from(FIFA_BUCKET).move(p, TRASH + "/" + stamp + "/" + p);
    if (error) return error.message || "move failed";
  }
  try { await purgeTrash(sb); } catch {}
  return "";
}

export async function purgeTrash(sb) {
  const { data } = await sb.storage.from(FIFA_BUCKET).list(TRASH, { limit: 1000 });
  const cutoff = Date.now() - TRASH_DAYS * 24 * 60 * 60 * 1000;
  for (const e of data || []) {
    const t = Number(e.name);
    if (!Number.isFinite(t) || t > cutoff) continue;
    const files = await listAll(sb, TRASH + "/" + e.name);
    if (files.length) await sb.storage.from(FIFA_BUCKET).remove(files);
  }
}

export async function existingFiles(sb, dir) {
  const { data } = await sb.storage.from(FIFA_BUCKET).list(dir, { limit: 1000 });
  return (data || []).filter((e) => e.id !== null).map((e) => dir + "/" + e.name);
}

function secret() {
  return process.env.FIFA_SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
}
const b64 = (s) => Buffer.from(s).toString("base64url");
const hmac = (s) => createHmac("sha256", secret()).update(s).digest("base64url");
function safeEq(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
const pinTag = (pin) => createHmac("sha256", secret()).update("pin:" + pin).digest("hex").slice(0, 20);

export function signToken(payload) {
  const body = b64(JSON.stringify(payload));
  return body + "." + hmac(body);
}
export function readToken(token) {
  if (!token || !secret()) return null;
  const [body, sig] = String(token).split(".");
  if (!body || !sig || !safeEq(sig, hmac(body))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return p && p.exp > Date.now() ? p : null;
  } catch { return null; }
}

export function hasFifaAccess(admin) {
  if (!admin) return false;
  return admin.role === "master" || admin.role === "fifa" || admin.fifaMentoring === true;
}
// Same sign-in as CODA itself (shared lockout, support key), plus the FIFA check.
export async function verifyCredentials(name, pin, ip) {
  const r = await authenticate(name, pin, "", ip);
  if (r.error) return r;
  if (!hasFifaAccess(r.admin)) return { error: "You do not have FIFA CE access.", status: 403 };
  return { admin: r.admin };
}

export function makeSessionToken(admin) {
  return signToken({ n: admin.name, k: norm(admin.name), s: !!admin.support, p: pinTag(admin.pin), exp: Date.now() + SESSION_MS });
}
export const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/api/fifa",
  maxAge: SESSION_MS / 1000,
});

// Guard for every FIFA route. Returns { ok:true, owner, name } or { ok:false, response }.
export async function requireFifa(request, { mutating = false } = {}) {
  const deny = (status, error) => ({ ok: false, response: Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } }) });
  try {
    if (mutating) {
      const origin = request.headers.get("origin");
      const host = request.headers.get("host");
      if (origin) {
        let oh = "";
        try { oh = new URL(origin).host; } catch {}
        if (oh !== host) return deny(403, "Cross-origin request refused.");
      }
    }
    const tok = readToken(request.cookies.get(FIFA_COOKIE)?.value);
    if (!tok) return deny(401, "Sign in to FIFA CE.");
    if (tok.s) {
      if (!supportKey() || tok.p !== pinTag(supportKey())) return deny(401, "Sign in to FIFA CE.");
      return { ok: true, owner: tok.k, name: tok.n };
    }
    const sb = adminClient();
    const settings = await loadPrivateSettings(sb);
    const me = settings.admins.find((a) => norm(a.name) === tok.k);
    if (!me || tok.p !== pinTag(String(me.pin))) return deny(401, "Sign in to FIFA CE.");
    const admin = { name: me.name, role: me.role, fifaMentoring: me.fifaMentoring === true };
    if (!hasFifaAccess(admin)) return deny(403, "You do not have FIFA CE access.");
    return { ok: true, owner: tok.k, name: me.name };
  } catch (e) {
    if (e && e.code === "NOT_CONFIGURED") return deny(503, e.message);
    return deny(500, "Server error.");
  }
}

// Work out whose row a request means and what the caller may do with it.
// `ownerParam` is the owner key the tracker sends for a mentee that was shared with the caller.
// Returns { owner, perm: "own" | "edit" | "view", row } or null when there is no such mentee / no access.
export async function resolveMentee(g, id, ownerParam) {
  const sb = adminClient();
  const want = ownerParam && norm(ownerParam) !== g.owner ? norm(ownerParam) : g.owner;
  const { data: row } = await sb.from("fifa_mentees").select("id,owner,data").eq("owner", want).eq("id", id).maybeSingle();
  if (!row) return null;
  if (want === g.owner) return { owner: want, perm: "own", row };
  const grants = row.data && Array.isArray(row.data.sharedWith) ? row.data.sharedWith : [];
  const mine = grants.find((x) => x && x.k === g.owner);
  if (!mine) return null;
  return { owner: want, perm: mine.w === "edit" ? "edit" : "view", row };
}
