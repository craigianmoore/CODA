import { NextResponse } from "next/server";
import { sameOrigin } from "../../../lib/admin/server";
import { beat } from "../../../lib/admin/presence";
import { getSession, describeSession } from "../../../lib/auth/session";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };

// Heartbeat from a signed-in browser tab. Client-reported, so it only ever feeds the
// "online now" list; it never grants anything.
export async function POST(request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin request refused." }, { status: 403, headers: NS });
  const sess = describeSession(await getSession(request));
  if (!sess) return NextResponse.json({ error: "Sign in required." }, { status: 401, headers: NS });
  let body = {};
  try { body = await request.json(); } catch {}
  try {
    // Identity comes from the signed session, never from the request body.
    await beat({ who: sess.name, role: sess.kind === "cet" ? "CET" : sess.role, signOut: body.signOut === true });
    return NextResponse.json({ ok: true }, { headers: NS });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200, headers: NS });
  }
}
