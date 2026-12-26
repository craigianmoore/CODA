import { NextResponse } from "next/server";
import { adminClient, kvGet, kvSet, sameOrigin, clientIp } from "../../../lib/admin/server";
import { logActivity } from "../../../lib/admin/activityLog";
import { getSession } from "../../../lib/auth/session";
import { SCOPED_TABLES, scopeFor, rowVisible, loadScopeContext } from "../../../lib/auth/scope";

export const dynamic = "force-dynamic";
const NS = { "Cache-Control": "no-store" };
const deny = (status, error) => NextResponse.json({ error }, { status, headers: NS });

// The ONLY door to CODA's data tables. The public Supabase key can no longer reach
// them (see the 2026-12 lockdown migration). Every call needs the signed session
// cookie; table and key names are allow-listed.
const TABLES = new Set(["coaches", "courses", "cets", "observations", "completed_tasks", "cet_assessments", "rapa_assessments", "rapa_incidents", "rapa_proposals"]);
const ADMIN_ONLY_WRITE_TABLES = new Set(["cets"]);
const KV_ADMIN_KEYS = new Set(["rapaHazardCatalogue", "closedCourseNumbers", "closedCourseBlocks", "newLabelCourses", "upcomingCourses", "adminSession"]);
const KV_READ_KEYS = new Set([...KV_ADMIN_KEYS]);
const MAX_BYTES = 2_000_000;

export async function POST(request) {
  // Browsers always send Origin on a POST; require it to match this site.
  if (!request.headers.get("origin") || !sameOrigin(request)) return deny(403, "Cross-origin request refused.");
  const s = await getSession(request);
  if (!s) return deny(401, "Sign in to continue.");
  let b = {};
  try { b = await request.json(); } catch { return deny(400, "Bad request."); }
  if (JSON.stringify(b).length > MAX_BYTES) return deny(413, "Too large.");
  const isAdmin = s.kind === "admin";
  const sb = adminClient();
  const ip = clientIp(request);
  const who = s.kind === "cet" ? s.cet.name : s.admin.name;
  const role = s.kind === "cet" ? "cet" : s.admin.role;
  // Refused requests are security events: record who tried what (never the record's contents).
  const refuse = async (status, error, what) => {
    await logActivity(sb, { who, role, action: "Request refused", detail: `${what} on ${String(b.table || b.key || "?").slice(0, 40)}: ${error}`, ok: false, ip });
    return deny(status, error);
  };
  try {
    if (b.op === "kvGet" || b.op === "kvSet" || b.op === "kvDelete") {
      const key = String(b.key || "");
      const own = s.kind === "admin" ? s.admin.name : s.cet.name;
      const isPref = key === `draftsSortMode:${own}`;
      if (!isPref && !KV_READ_KEYS.has(key)) return refuse(403, "Not allowed.", b.op);
      if (b.op === "kvGet") return NextResponse.json({ value: await kvGet(sb, key) }, { headers: NS });
      if (!isPref && !isAdmin) return refuse(403, "Admins only.", b.op);
      if (b.op === "kvSet") { await kvSet(sb, key, b.value); if (!isPref) await logActivity(sb, { who, role, action: "Changed shared setting", detail: key, ip }); return NextResponse.json({ ok: true }, { headers: NS }); }
      const { error } = await sb.from("kv_settings").delete().eq("key", key);
      if (error) throw error;
      return NextResponse.json({ ok: true }, { headers: NS });
    }
    const table = String(b.table || "");
    if (!TABLES.has(table)) return deny(403, "Not allowed.");
    const scope = SCOPED_TABLES.has(table) ? await scopeFor(s) : null;
    if (scope) await loadScopeContext(sb, scope, table);
    // Compliance details (WWCC number and expiry, First Aid expiry) are for admins and the
    // CET themselves. Another CET in the same federation never receives them.
    // Pay details (`pay`: employment type, rate, hours, award grade) go further: only a Full
    // Admin or an MF Admin ever receives them, and not even the CET themselves.
    const PRIVATE_CET_FIELDS = ["wwccNumber", "wwccExpiry", "firstAidExpiry", "cprExpiry"];
    const canSeePay = s.kind === "admin" && (s.admin.role === "master" || s.admin.role === "lead");
    const redact = (r) => {
      if (table !== "cets") return r;
      const hideCompliance = s.kind === "cet" && String(r.id) !== String(scope && scope.id);
      if (canSeePay && !hideCompliance) return r;
      const data = { ...(r.data || {}) };
      if (!canSeePay) delete data.pay;
      if (hideCompliance) PRIVATE_CET_FIELDS.forEach((k) => { delete data[k]; });
      return { ...r, data };
    };
    const visible = (rows) => (scope ? (rows || []).filter((r) => rowVisible(scope, table, { ...r.data, id: r.id })).map(redact) : rows || []);
    if (b.op === "list") {
      const { data, error } = await sb.from(table).select("id, data");
      if (error) throw error;
      return NextResponse.json({ rows: visible(data) }, { headers: NS });
    }
    if (b.op === "get") {
      const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 200) : [];
      const { data, error } = await sb.from(table).select("id, data").in("id", ids);
      if (error) throw error;
      return NextResponse.json({ rows: visible(data) }, { headers: NS });
    }
    if (b.op === "upsert" || b.op === "remove") {
      if (ADMIN_ONLY_WRITE_TABLES.has(table) && !isAdmin) return refuse(403, "Admins only.", b.op);
      // Writes must stay inside what the caller may see: both the record being
      // replaced and the one being saved. (CET course-progress writes are left open
      // because the app records them for candidates on courses a CET is running.)
      // Saving stays open for CETs on course progress, but DELETING is held to what they can see.
      const guard = scope && !(table === "completed_tasks" && s.kind === "cet" && b.op === "upsert");
      if (guard) {
        const id = String(b.op === "upsert" ? (b.item && b.item.id) || "" : b.id || "");
        const { data: cur } = await sb.from(table).select("id, data").eq("id", id).maybeSingle();
        if (cur && !rowVisible(scope, table, { ...cur.data, id: cur.id })) return refuse(403, "Not allowed.", b.op);
        // A new record is judged on what is saved, except coaches, and except for CETs
        // outside observations (their name fields may legitimately be blank on a draft).
        const skipItem = table === "coaches" || (s.kind === "cet" && table !== "observations");
        if (b.op === "upsert" && !skipItem && !rowVisible(scope, table, b.item)) return refuse(403, "Not allowed.", b.op);
      }
      // Only a Full Admin can approve, return or decide. Everyone else may only save a
      // record in its fresh state, or leave the decision fields exactly as they are.
      if (b.op === "upsert" && (table === "rapa_assessments" || table === "rapa_proposals") && !(s.kind === "admin" && s.admin.role === "master")) {
        const prot = table === "rapa_assessments"
          ? ["status", "execSignoff", "approvedBy", "approvedAt", "decision", "decisionNote", "decidedAt"]
          : ["status", "decision", "decidedAt", "decisionBy"];
        const fresh = table === "rapa_assessments" ? { status: "submitted" } : { status: "pending" };
        const id = String((b.item && b.item.id) || "");
        const { data: cur } = await sb.from(table).select("data").eq("id", id).maybeSingle();
        const c = (cur && cur.data) || {}, it = b.item || {};
        const norm = (v) => String(v == null ? "" : v);
        const same = prot.every((k) => norm(it[k]) === norm(c[k]));
        const isFresh = prot.every((k) => norm(it[k]) === (k in fresh ? fresh[k] : ""));
        const isDraft = table === "rapa_assessments" && norm(it.status) === "draft" && prot.filter((k) => k !== "status").every((k) => norm(it[k]) === "");
        if (!same && !isFresh && !isDraft) return refuse(403, "Only a Full Admin can approve or decide this.", b.op);
      }
      // CET training sign-offs and observed-course records: Full Admin, or an MF Admin for CETs in
      // their own federation(s). Anyone else may save a CET but must leave `training` as it is.
      if (b.op === "upsert" && table === "cets") {
        const id = String((b.item && b.item.id) || "");
        const { data: cur } = await sb.from("cets").select("data").eq("id", id).maybeSingle();
        const before = JSON.stringify((cur && cur.data && cur.data.training) || null);
        const after = JSON.stringify((b.item && b.item.training) || null);
        if (before !== after) {
          const mfsOf = (s.kind === "admin" && s.admin.memberFederations) || (s.kind === "admin" && s.admin.memberFederation ? [s.admin.memberFederation] : []);
          const cetMfs = ((cur && cur.data && cur.data.memberFederations) || (b.item && b.item.memberFederations)) || [];
          const ok = s.kind === "admin" && (s.admin.role === "master" || (s.admin.role === "lead" && cetMfs.some((k) => mfsOf.includes(k))));
          if (!ok) return refuse(403, "Only a Full Admin or the CET's MF Admin can change training sign-offs.", b.op);
        }
        // Pay details: only a Full Admin, or the MF Admin of the CET's own federation(s), may change
        // them. Anyone else saves the CET with pay left exactly as it is (they never received it).
        const mfsOfPay = (s.kind === "admin" && s.admin.memberFederations) || (s.kind === "admin" && s.admin.memberFederation ? [s.admin.memberFederation] : []);
        const cetMfsPay = ((cur && cur.data && cur.data.memberFederations) || (b.item && b.item.memberFederations)) || [];
        const payOk = s.kind === "admin" && (s.admin.role === "master" || (s.admin.role === "lead" && cetMfsPay.some((k) => mfsOfPay.includes(k))));
        if (!payOk && b.item && typeof b.item === "object") {
          if (cur && cur.data && cur.data.pay !== undefined) b.item.pay = cur.data.pay; else delete b.item.pay;
        }
      }
      if (b.op === "upsert") {
        const item = b.item;
        if (!item || typeof item !== "object" || !item.id) return deny(400, "Bad record.");
        const { error } = await sb.from(table).upsert({ id: String(item.id), data: item, updated_at: new Date().toISOString() });
        if (error) throw error;
      } else {
        const { error } = await sb.from(table).delete().eq("id", String(b.id || ""));
        if (error) throw error;
        await logActivity(sb, { who, role, action: "Deleted record", detail: `${table} #${String(b.id || "").slice(0, 40)}`, ip });
      }
      return NextResponse.json({ ok: true }, { headers: NS });
    }
    return deny(400, "Unknown operation.");
  } catch (e) {
    if (e && e.code === "NOT_CONFIGURED") return deny(503, e.message);
    return deny(500, "Server error.");
  }
}
