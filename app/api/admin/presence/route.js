import { NextResponse } from "next/server";
import { authenticate, clientIp, sameOrigin } from "../../../../lib/admin/server";
import { listPresence } from "../../../../lib/admin/presence";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };

// Full Admin or MF Admin only: { name, pin } returns who is online now and who was seen in the last 24 hours.
export async function POST(request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin request refused." }, { status: 403, headers: NS });
  let body = {};
  try { body = await request.json(); } catch {}
  try {
    const a = await authenticate(body.name, body.pin, "", clientIp(request));
    if (a.error) return NextResponse.json({ error: a.error }, { status: a.status, headers: NS });
    if (a.admin.role !== "master" && a.admin.role !== "lead") return NextResponse.json({ error: "Only a Full Admin or MF Admin can see who is online." }, { status: 403, headers: NS });
    try {
      return NextResponse.json(await listPresence(), { headers: NS });
    } catch {
      return NextResponse.json({ online: [], recent: [], unavailable: true }, { headers: NS });
    }
  } catch (e) {
    return NextResponse.json({ error: e && e.code === "NOT_CONFIGURED" ? e.message : "Server error." }, { status: e && e.code === "NOT_CONFIGURED" ? 503 : 500, headers: NS });
  }
}
