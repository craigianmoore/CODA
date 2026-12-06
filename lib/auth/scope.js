// Server-side record scoping. Mirrors the rules the screen already applies
// (sessionCanSeeRecord in CoachObservationApp.jsx) so they are enforced where
// they can't be bypassed: a signed-in person only receives records they are
// entitled to see, whatever they ask the API for.
//   - Full Admin (master): everything.   - MF Admin / MF Coordinator: their federation(s).
//   - Course Admin: assigned course numbers (and coordinator federations).
//   - CET: their own observations, plus courses they have been granted.
//   - FIFA CE (admin tier "fifa"): no CODA records.
// Emergency switch: set CODA_SCOPE_OFF=1 in Vercel to disable (reads revert to "any signed-in user").
import { adminClient } from "../admin/server";
import { loadCetAccess } from "../admin/cetAccess";

const key = (v) => String(v == null ? "" : v).trim().toLowerCase();
const eq = (a, b) => key(a) === key(b);
export const SCOPED_TABLES = new Set(["observations", "completed_tasks", "coaches", "cets", "cet_assessments", "rapa_assessments", "rapa_incidents", "rapa_proposals"]);
// Coach/CET/RAPA/assessment records: see rowVisible. The course library (templates, no people) stays open to any signed-in person.

export async function scopeFor(session) {
  if (session.kind === "cet") {
    const g = (await loadCetAccess(adminClient()))[session.cet.id] || {};
    return { kind: "cet", id: session.cet.id, name: session.cet.name, courses: g.assignedCourseNumbers || [], coordMfs: g.coordinatorMfs || [] };
  }
  const a = session.admin;
  const role = a.role || "master";
  const mfs = a.memberFederations || (a.memberFederation ? [a.memberFederation] : []);
  return { kind: "admin", role, mfs, courses: a.assignedCourseNumbers || [], coordMfs: (a.coordinatorMfs || []).filter((k) => mfs.includes(k)) };
}

// One record. courseNumber/mfKey come from the record; opts.noCourseOk lets
// course-less records through (informal sessions); opts.own marks the CET's own work.
export function canSee(scope, courseNumber, mfKey, opts = {}) {
  if (process.env.CODA_SCOPE_OFF === "1") return true;
  if (scope.kind === "cet") {
    if (opts.own) return true;
    if (!key(courseNumber)) return !!opts.noCourseOk;
    return scope.courses.some((n) => eq(n, courseNumber)) || scope.coordMfs.includes(mfKey);
  }
  if (scope.role === "fifa") return false;
  if (scope.role === "master") return true;
  if (scope.role === "course") return scope.courses.some((n) => eq(n, courseNumber)) || scope.coordMfs.includes(mfKey);
  return scope.mfs.includes(mfKey); // lead, coordinator
}

// Extra lookups some tables need before rows can be judged (run once per request).
export async function loadScopeContext(sb, scope, table) {
  if (scope.kind === "cet") {
    const { data } = await sb.from("cets").select("data").eq("id", String(scope.id)).maybeSingle();
    scope.cetMfs = (data && data.data && data.data.memberFederations) || [];
  }
  if (table === "coaches") {
    scope.coachOk = new Set(); scope.coachAny = new Set();
    for (const t of ["observations", "completed_tasks"]) {
      const { data, error } = await sb.from(t).select("id, data");
      if (error) throw error;
      for (const r of data || []) {
        const d = r.data || {};
        if (!d.coachId) continue;
        scope.coachAny.add(String(d.coachId));
        if (rowVisible(scope, t, d)) scope.coachOk.add(String(d.coachId));
      }
    }
  }
}

const myMfs = (scope) => (scope.kind === "cet" ? scope.cetMfs || [] : scope.mfs || []);
const overlaps = (a, b) => (a || []).some((x) => (b || []).includes(x));

export function rowVisible(scope, table, data) {
  const d = data || {};
  if (process.env.CODA_SCOPE_OFF === "1") return true;
  const isCet = scope.kind === "cet";
  const adminMf = !isCet && ["lead", "coordinator"].includes(scope.role);
  if (table === "coaches") {
    if (!isCet && scope.role === "fifa") return false;
    if (!isCet && scope.role === "master") return true;
    const id = String(d.id == null ? "" : d.id);
    const tags = d.memberFederations || [];
    if (scope.coachOk && scope.coachOk.has(id)) return true;
    if (tags.length) return overlaps(tags, myMfs(scope));
    return !(scope.coachAny && scope.coachAny.has(id)); // untagged and not linked to anyone's records yet
  }
  if (table === "cets") {
    if (isCet) return eq(d.id, scope.id) || overlaps(d.memberFederations, scope.cetMfs);
    if (scope.role === "fifa") return false;
    if (scope.role === "master") return true;
    return overlaps(d.memberFederations, scope.mfs);
  }
  if (table === "cet_assessments") {
    if (isCet) return eq(d.cetId, scope.id) || eq(d.cetName, scope.name) || eq(d.assessorName, scope.name);
    return canSee(scope, d.courseNumber, d.memberFederation, { noCourseOk: true });
  }
  if (table === "rapa_assessments" || table === "rapa_incidents" || table === "rapa_proposals") {
    if (isCet) {
      if (table === "rapa_assessments") return eq(d.leadCetId, scope.id) || eq(d.leadCetName, scope.name) || eq(d.assessorName, scope.name);
      if (table === "rapa_incidents") return eq(d.repNameId, scope.id) || eq(d.repName, scope.name);
      return eq(d.proposedById, scope.id) || eq(d.proposedByName, scope.name);
    }
    if (scope.role === "master") return true;
    if (table === "rapa_proposals") return adminMf; // proposals carry no federation
    // Only Full Admin sees an assessment before it is approved.
    return adminMf && d.status === "approved" && scope.mfs.includes(d.memberFederation);
  }
  if (table === "observations") {
    const own = scope.kind === "cet" && eq(d.coachEducatorName, scope.name);
    return canSee(scope, d.courseNumber, d.memberFederation, { noCourseOk: true, own });
  }
  if (table === "completed_tasks") return canSee(scope, d.courseNumber, d.memberFederation, { noCourseOk: scope.kind !== "cet" });
  return true;
}
