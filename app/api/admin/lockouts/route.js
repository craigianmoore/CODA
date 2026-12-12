import { NextResponse } from "next/server";
import { adminClient, authenticate, clientIp, sameOrigin, kvGet, kvSet, loadPrivateSettings, norm } from "../../../../lib/admin/server";
import { logActivity } from "../../../../lib/admin/activityLog";
import { activeLockInfo } from "../../../../lib/auth/lockout";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };
const out = (body, status = 200) => NextResponse.json(body, { status, headers: NS });
const overlap = (a, b) => (a || []).some((x) => (b || []).includes(x));

// Full Admin or MF Admin: { name, pin, action: "list" } shows who is locked out right now;
// { action: "unlock", target } clears that lock early. A Full Admin can clear anyone. An MF Admin
// can clear CETs and Course Admins / Coordinators in their own federation(s), nobody else.
export async function POST(request) {
  if (!sameOrigin(request)) return out({ error: "Cross-origin request refused." }, 403);
  let body = {};
  try { body = await request.json(); } catch {}
  try {
    const a = await authenticate(body.name, body.pin, "", clientIp(request));
    if (a.error) return out({ error: a.error }, a.status);
    if (a.admin.role !== "master" && a.admin.role !== "lead") return out({ error: "Only a Full Admin or MF Admin can unlock accounts." }, 403);
    const sb = adminClient();
    const locks = (await kvGet(sb, "adminLockouts")) || {};
    const settings = await loadPrivateSettings(sb);
    const { data: cetRows } = await sb.from("cets").select("id,data");
    const cets = new Map((cetRows || []).map((r) => [String(r.id), r.data || {}]));
    const myMfs = a.admin.memberFederations || [];

    // Describe one stored lock key as { label, kind, mine } or null when it isn't a known account.
    const describe = (key) => {
      if (key.startsWith("cet:")) {
        const c = cets.get(key.slice(4));
        if (!c) return null;
        return { label: String(c.name || key), kind: "CET", allowed: a.admin.role === "master" || overlap(c.memberFederations, myMfs) };
      }
      const t = settings.admins.find((x) => norm(x.name) === key);
      if (!t) return { label: key, kind: "Admin", allowed: a.admin.role === "master" };
      const low = t.role === "course" || t.role === "coordinator";
      return { label: t.name, kind: "Admin", allowed: a.admin.role === "master" || (low && overlap(t.memberFederations, myMfs)) };
    };

    if (body.action === "unlock") {
      const target = String(body.target || "");
      if (!target || !locks[target]) return out({ error: "That account is not locked." }, 404);
      const d = describe(target);
      if (!d || !d.allowed) return out({ error: "You don't have permission to unlock that account." }, 403);
      const next = { ...locks }; delete next[target];
      await kvSet(sb, "adminLockouts", next);
      await logActivity(sb, { who: a.admin.name, role: a.admin.role, action: "Unlocked account", detail: d.label, ip: clientIp(request) });
      return out({ ok: true });
    }
    const rows = [];
    for (const [key, entry] of Object.entries(locks)) {
      const info = activeLockInfo(entry);
      if (!info) continue;
      const d = describe(key);
      if (!d || !d.allowed) continue;
      rows.push({ target: key, label: d.label, kind: d.kind, until: info.until, everyone: info.account, addresses: info.addresses });
    }
    return out({ locked: rows.sort((x, y) => y.until - x.until) });
  } catch (e) {
    return out({ error: e && e.code === "NOT_CONFIGURED" ? e.message : "Server error." }, e && e.code === "NOT_CONFIGURED" ? 503 : 500);
  }
}
