import { NextResponse } from "next/server";
import { adminClient, authenticate, clientIp, publicAdmin, sameOrigin } from "../../../../lib/admin/server";
import { loadCetAccess } from "../../../../lib/admin/cetAccess";
import { SESSION_COOKIE, cookieOptions, makeAdminToken, makeCetToken, authenticateCet, getSession, describeSession } from "../../../../lib/auth/session";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };
const deny = (status, error, extra = {}) => NextResponse.json({ error, ...extra }, { status, headers: NS });
const fail = (e) => (e && e.code === "NOT_CONFIGURED" ? deny(503, e.message) : deny(500, "Server error."));

// Who am I? (the page asks this on load; it never trusts its own localStorage.)
export async function GET(request) {
  try {
    const s = await getSession(request);
    if (!s) return NextResponse.json({ session: null }, { headers: NS });
    const out = describeSession(s);
    if (s.kind === "cet") {
      const g = (await loadCetAccess(adminClient()))[s.cet.id] || {};
      out.assignedCourseNumbers = g.assignedCourseNumbers || [];
      out.coordinatorMfs = g.coordinatorMfs || [];
    }
    return NextResponse.json({ session: out }, { headers: NS });
  } catch (e) { return fail(e); }
}

// Sign in. { type:"admin", name, pin } or { type:"cet", cetId, pin }. Sets the httpOnly cookie.
export async function POST(request) {
  if (!sameOrigin(request)) return deny(403, "Cross-origin request refused.");
  let body = {};
  try { body = await request.json(); } catch {}
  try {
    if (body.type === "cet") {
      const r = await authenticateCet(body.cetId, String(body.pin || ""), clientIp(request));
      if (r.error) return deny(r.status, r.error, r.lockedUntil ? { lockedUntil: r.lockedUntil } : {});
      const g = (await loadCetAccess(adminClient()))[r.cet.id] || {};
      const res = NextResponse.json({ ok: true, session: { kind: "cet", cetId: r.cet.id, name: r.cet.name, assignedCourseNumbers: g.assignedCourseNumbers || [], coordinatorMfs: g.coordinatorMfs || [] } }, { headers: NS });
      res.cookies.set(SESSION_COOKIE, makeCetToken(r.cet, r.pinTag), cookieOptions());
      return res;
    }
    const a = await authenticate(body.name, body.pin, "Sign in", clientIp(request));
    if (a.error) return deny(a.status, a.error, a.lockedUntil ? { lockedUntil: a.lockedUntil } : {});
    const res = NextResponse.json({ ok: true, admin: publicAdmin(a.admin) }, { headers: NS });
    res.cookies.set(SESSION_COOKIE, makeAdminToken(a.admin), cookieOptions());
    return res;
  } catch (e) { return fail(e); }
}

export async function DELETE(request) {
  if (!sameOrigin(request)) return deny(403, "Cross-origin request refused.");
  const res = NextResponse.json({ ok: true }, { headers: NS });
  res.cookies.set(SESSION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  return res;
}
