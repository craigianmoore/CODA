import { NextResponse } from "next/server";
import { adminClient } from "../../../../lib/admin/server";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };

// Pre-sign-in: ONLY id + name of each CET, so the sign-in screen can show the name picker.
export async function GET() {
  try {
    const { data, error } = await adminClient().from("cets").select("id,data");
    if (error) throw error;
    const cets = (data || []).filter((r) => !(r.data && r.data.deletedAt)).map((r) => ({ id: r.id, name: String((r.data && r.data.name) || "") }));
    return NextResponse.json({ cets }, { headers: NS });
  } catch (e) {
    return NextResponse.json({ error: "Server error." }, { status: e && e.code === "NOT_CONFIGURED" ? 503 : 500, headers: NS });
  }
}
