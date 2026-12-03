import { NextResponse } from "next/server";
import { sameOrigin } from "../../../lib/admin/server";
import { beat } from "../../../lib/admin/presence";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };

// Heartbeat from a signed-in browser tab. Client-reported, so it only ever feeds the
// "online now" list; it never grants anything.
export async function POST(request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin request refused." }, { status: 403, headers: NS });
  let body = {};
  try { body = await request.json(); } catch {}
  if (!String(body.who || "").trim()) return NextResponse.json({ error: "Invalid." }, { status: 400, headers: NS });
  try {
    await beat({ who: body.who, role: body.role, signOut: body.signOut === true });
    return NextResponse.json({ ok: true }, { headers: NS });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200, headers: NS });
  }
}
