// Loads INVENTED data into a TEST copy of CODA's database. Never use on production.
// Usage (from the repo root):
//   NEXT_PUBLIC_SUPABASE_URL=https://<test-ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<test key> \
//   node test-copy/seed.mjs --confirm-host <test-ref>.supabase.co
// Writes the test sign-ins to test-copy/test-accounts.txt (git-ignored). Share that file only with the tester.
import { createClient } from "@supabase/supabase-js";
import { scryptSync, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const i = process.argv.indexOf("--confirm-host");
const confirm = i > -1 ? process.argv[i + 1] : "";
let host = ""; try { host = new URL(url).host; } catch {}
if (!url || !key || !host || confirm !== host) {
  console.error("Refusing to run. Set both env vars and pass --confirm-host exactly equal to the Supabase host of the TEST project (" + (host || "unset") + ").");
  process.exit(1);
}
const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const hashPin = (pin) => { const salt = randomBytes(16).toString("hex"); return { salt, hash: scryptSync(String(pin), salt, 32).toString("hex") }; };
const pin6 = () => String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));
const must = async (p, what) => { const { error } = await p; if (error) { console.error("FAILED:", what, error.message); process.exit(1); } };
const put = (table, rows) => must(sb.from(table).upsert(rows.map((d) => ({ id: d.id, data: d }))), table);

const accounts = [];
const admin = (name, role, extra = {}) => { const pin = pin6(); const h = hashPin(pin); accounts.push(`Admin  | ${name} | ${role} | PIN ${pin}`); return { name, role, ...extra, pin: h.hash, pinSalt: h.salt, pinFmt: "s1", pinLen: 6 }; };
const admins = [
  admin("Test Full Admin", "master"),
  admin("Test MF Admin FV", "lead", { memberFederations: ["FV"] }),
  admin("Test MF Admin Capital", "lead", { memberFederations: ["Capital"] }),
  admin("Test Coordinator FV", "coordinator", { memberFederations: ["FV"] }),
  admin("Test Course Admin FV", "course", { memberFederations: ["FV"], assignedCourseNumbers: ["TEST-FV-001"], coordinatorMfs: [] }),
  admin("Test FIFA Mentor", "fifa"),
];
await must(sb.from("kv_settings").upsert({ key: "adminSettings", data: { admins, maxAdmins: 6, maxCourseAdminsPerMf: 4, mfSlots: {}, sessionHostName: "Test Full Admin" } }), "adminSettings");

const cets = [
  { id: "cet-fv", name: "Test CET Victoria", club: "Test Club FV", level: "A", memberFederations: ["FV"] },
  { id: "cet-cap", name: "Test CET Capital", club: "Test Club Capital", level: "A", memberFederations: ["Capital"] },
];
await put("cets", cets);
const cetPins = {};
for (const c of cets) { const pin = pin6(); cetPins[c.id] = hashPin(pin); accounts.push(`CET    | ${c.name} | id ${c.id} | PIN ${pin}`); }
await must(sb.from("kv_settings").upsert({ key: "cetPins", data: { byCetId: cetPins } }), "cetPins");
await must(sb.from("kv_settings").upsert({ key: "cetAccess", data: { byCetId: { "cet-fv": { assignedCourseNumbers: ["TEST-FV-001"], coordinatorMfs: [] }, "cet-cap": { assignedCourseNumbers: ["TEST-CAP-001"], coordinatorMfs: [] } } } }), "cetAccess");

const coaches = [];
const mk = (mf, n) => { const id = `coach-${mf.toLowerCase()}-${n}`; coaches.push({ id, name: `Test Coach ${mf} ${n}`, club: `Test Club ${mf}`, level: "C", topics: [], faNumber: "", memberFederations: [mf] }); return id; };
const fvCoaches = [1, 2, 3].map((n) => mk("FV", n));
const capCoaches = [1, 2, 3].map((n) => mk("Capital", n));
await put("coaches", coaches);

const tasks = []; const obs = [];
const add = (mf, ids, course, cet) => ids.forEach((cid, n) => {
  const name = coaches.find((c) => c.id === cid).name;
  tasks.push({ id: `task-${cid}`, coachId: cid, coachName: name, courseNumber: course, courseTitle: "Test C Diploma (invented)", memberFederation: mf });
  obs.push({ id: `obs-${cid}`, status: "submitted", coachId: cid, coachName: name, coachEducatorName: cet, educatorRole: "CET", date: `2026-10-0${n + 1}`, memberFederation: mf, sessionType: "formal", formalCourseName: "Test C Diploma", courseNumber: course, ageGroup: "U12", sessionTopic: "Invented test session", strengths: "Invented test feedback.", areas_feedback: "Invented test feedback.", actionPlan: ["Invented action"] });
});
add("FV", fvCoaches, "TEST-FV-001", "Test CET Victoria");
add("Capital", capCoaches, "TEST-CAP-001", "Test CET Capital");
await put("completed_tasks", tasks);
await put("observations", obs);

await put("rapa_assessments", [
  { id: "rapa-fv-approved", session: "Invented session A", venue: "Test Oval", date: "2026-10-05", leadCetId: "cet-fv", leadCetName: "Test CET Victoria", memberFederation: "FV", hazards: [], assessorName: "Test Full Admin", status: "approved" },
  { id: "rapa-cap-pending", session: "Invented session B", venue: "Test Park", date: "2026-10-06", leadCetId: "cet-cap", leadCetName: "Test CET Capital", memberFederation: "Capital", hazards: [], assessorName: "Test CET Capital", status: "submitted" },
]);
await put("rapa_proposals", [{ id: "prop-1", name: "Wet pitch (amendment suggested)", category: "weather", desc: "Invented proposal", proposedById: "cet-fv", proposedByName: "Test CET Victoria", date: "2026-10-07", status: "pending" }]);
await put("rapa_incidents", [{ id: "inc-1", course: "TEST-FV-001", ref: "INV-1", reportDate: "2026-10-08", venue: "Test Oval", p1Name: "Invented Person", incDesc: "Invented incident for testing.", repNameId: "cet-fv", repName: "Test CET Victoria", status: "submitted", memberFederation: "FV" }]);

const header = "CODA TEST ACCOUNTS (invented data, test copy only). Give this file only to the tester.\nSign in at the test site URL. Admins use name + PIN; CETs pick their name + PIN.\n\n";
writeFileSync(new URL("./test-accounts.txt", import.meta.url), header + accounts.join("\n") + "\n");
console.log("Seeded. Sign-ins written to test-copy/test-accounts.txt");
