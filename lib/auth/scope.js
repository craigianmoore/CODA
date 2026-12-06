// Server-side record scoping. Mirrors the rules the screen already applies
// (sessionCanSeeRecord in CoachObservationApp.jsx) so they are enforced where
// they can't be bypassed: a signed-in person only receives records they are
// entitled to see, whatever they ask the API for.
//   - FA Admin (master): everything.   - MF Admin / MF Coordinator: their federation(s).
//   - Course Admin: assigned course numbers (and coordinator federations).
//   - CET: their own observations, plus courses they have been granted.
//   - FIFA CE (admin tier "fifa"): no CODA records.
// Emergency switch: set CODA_SCOPE_OFF=1 in Vercel to disable (reads revert to "any signed-in user").
import { adminClient } from "../admin/server";
import { loadCetAccess } from "../admin/cetAccess";

const key = (v) => String(v == null ? "" : v).trim().toLowerCase();
const eq = (a, b) => key(a) === key(b);
export const SCOPED_TABLES = new Set(["observations", "completed_tasks"]);

export async function scopeFor(session) {
  if (session.kind === "cet") {
    const g = (await loadCetAccess(adminClient()))[session.cet.id] || {};
    return { kind: "cet", name: session.cet.name, courses: g.assignedCourseNumbers || [], coordMfs: g.coordinatorMfs || [] };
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

export function rowVisible(scope, table, data) {
  const d = data || {};
  if (table === "observations") {
    const own = scope.kind === "cet" && eq(d.coachEducatorName, scope.name);
    return canSee(scope, d.courseNumber, d.memberFederation, { noCourseOk: true, own });
  }
  if (table === "completed_tasks") return canSee(scope, d.courseNumber, d.memberFederation, { noCourseOk: scope.kind !== "cet" });
  return true;
}
