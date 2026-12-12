import { NextResponse } from "next/server";
import { sameOrigin } from "../../../lib/admin/server";
import { getSession } from "../../../lib/auth/session";
import { COACH_ID, linkStatus, createLink, revokeLink, allSubmissions } from "../../../lib/idp/links";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };

// Used by CODA to make, check and turn off a coach's IDP link, and to collect what coaches have
// submitted. Same-origin only; the submissions it returns are merged into the coach records by the app.
export async function POST(request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Cross-origin request refused." }, { status: 403, headers: NS });
  // Needs the signed session cookie: without it anyone could read every coach's submitted IDP or make/revoke links.
  const sess = await getSession(request);
  if (!sess) return NextResponse.json({ error: "Sign in to continue." }, { status: 401, headers: NS });
  if (sess.kind === "admin" && sess.admin.role === "fifa") return NextResponse.json({ error: "Not allowed." }, { status: 403, headers: NS });
  let b;
  try { b = await request.json(); } catch { return NextResponse.json({ error: "Bad JSON." }, { status: 400, headers: NS }); }
  const origin = new URL(request.url).origin;
  try {
    if (b.action === "submissions") return NextResponse.json({ submissions: await allSubmissions() }, { headers: NS });
    const id = b && b.coachId;
    if (typeof id !== "string" || !COACH_ID.test(id)) return NextResponse.json({ error: "Bad coach." }, { status: 400, headers: NS });
    if (b.action === "create") return NextResponse.json(await createLink({ coachId: id, coachName: b.coachName, club: b.club, level: b.level, who: b.who, days: b.days }, origin), { headers: NS });
    if (b.action === "revoke") { await revokeLink(id); return NextResponse.json({ active: false }, { headers: NS }); }
    return NextResponse.json(await linkStatus(id, origin), { headers: NS });
  } catch {
    return NextResponse.json({ error: "IDP links are not set up yet (run the IDP links migration)." }, { status: 500, headers: NS });
  }
}
