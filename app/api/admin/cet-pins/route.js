import { NextResponse } from "next/server";
import { logActivity } from "../../../../lib/admin/activityLog";
import { adminClient, authenticate, clientIp, sameOrigin } from "../../../../lib/admin/server";
import { loadCetPins, saveCetPins, hashPin, randomPin } from "../../../../lib/auth/session";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };
const deny = (status, error) => NextResponse.json({ error }, { status, headers: NS });

// Full Admins and MF Admins issue or reset a CET's 6-digit PIN. Body: { name, pin (the admin's own),
// cetId, cetName, action: "list" | "set" }. "set" generates a random PIN and returns it ONCE; only
// a salted hash is stored. "list" says which CETs have a PIN (never the PINs).
export async function POST(request) {
  if (!sameOrigin(request) || !request.headers.get("origin")) return deny(403, "Cross-origin request refused.");
  let b = {};
  try { b = await request.json(); } catch {}
  try {
    const a = await authenticate(b.name, b.pin, "", clientIp(request));
    if (a.error) return deny(a.status, a.error);
    if (!["master", "lead"].includes(a.admin.role)) return deny(403, "Only a Full Admin or MF Admin can issue CET PINs.");
    const sb = adminClient();
    const pins = await loadCetPins(sb);
    if (b.action === "list") return NextResponse.json({ hasPin: Object.keys(pins) }, { headers: NS });
    const cetId = String(b.cetId || "");
    if (!cetId) return deny(400, "Missing CET.");
    const { data: row } = await sb.from("cets").select("id").eq("id", cetId).maybeSingle();
    if (!row) return deny(404, "No such CET.");
    const newPin = randomPin();
    await saveCetPins(sb, { ...pins, [cetId]: hashPin(newPin) });
    await logActivity(sb, { who: a.admin.name, role: a.admin.role, action: "CET PIN issued", detail: String(b.cetName || cetId).slice(0, 80) });
    return NextResponse.json({ ok: true, pin: newPin }, { headers: NS });
  } catch (e) {
    return deny(e && e.code === "NOT_CONFIGURED" ? 503 : 500, e && e.code === "NOT_CONFIGURED" ? e.message : "Server error.");
  }
}
