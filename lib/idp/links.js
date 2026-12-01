// Coach IDP links: a random, unguessable token per link, stored server-side only (service_role).
// One active link per coach. The coach can open it, fill in their IDP and come back to edit it
// until the link expires or is turned off.
import { randomBytes } from "node:crypto";
import { adminClient } from "../admin/server";

export const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
export const COACH_ID = /^[^\s\u0000-\u001f]{1,120}$/;
export const DEFAULT_DAYS = 120;
export const MAX_DAYS = 365;
const T = "coach_idp_links";

// What the coach may fill in, and the longest each answer can be.
export const FIELDS = {
  team: 120,
  yearsCoaching: 40,
  qualifications: 200,
  mentor: 120,
  strengths: 3000,
  performanceGap: 3000,
  goalsPlan: 3000,
};

const clean = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\r\n?/g, "\n").trim().slice(0, max);
const activeRow = (r) => r && !r.revoked_at && new Date(r.expires_at).getTime() > Date.now();
const shape = (r, origin) => r && activeRow(r)
  ? { active: true, url: origin + "/idp/" + r.token, expiresAt: r.expires_at, createdAt: r.created_at, lastViewedAt: r.last_viewed_at || null, submittedAt: r.submitted_at || null }
  : { active: false };

async function current(coachId) {
  const { data, error } = await adminClient().from(T).select("*").eq("coach_id", coachId).is("revoked_at", null).order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error("db");
  return data && data[0];
}
export async function linkStatus(coachId, origin) { return shape(await current(coachId), origin); }

export async function createLink({ coachId, coachName, club, level, who, days }, origin) {
  const d = Math.min(MAX_DAYS, Math.max(1, Math.round(Number(days)) || DEFAULT_DAYS));
  const now = new Date();
  const sb = adminClient();
  // A new link keeps the coach's earlier answers so nothing they wrote is lost.
  const prev = await current(coachId);
  await sb.from(T).update({ revoked_at: now.toISOString() }).eq("coach_id", coachId).is("revoked_at", null);
  const row = {
    token: randomBytes(24).toString("base64url"), coach_id: coachId,
    coach_name: clean(coachName, 120), club: clean(club, 120), level: clean(level, 80), created_by: clean(who, 80),
    created_at: now.toISOString(), expires_at: new Date(now.getTime() + d * 864e5).toISOString(),
    submitted_at: prev ? prev.submitted_at || null : null, submission: prev ? prev.submission || null : null,
  };
  const { error } = await sb.from(T).insert(row);
  if (error) throw new Error("db");
  return shape(row, origin);
}
export async function revokeLink(coachId) {
  const { error } = await adminClient().from(T).update({ revoked_at: new Date().toISOString() }).eq("coach_id", coachId).is("revoked_at", null);
  if (error) throw new Error("db");
}

// Every coach's latest submission (for the app to merge into the coach records). No tokens.
export async function allSubmissions() {
  const { data, error } = await adminClient().from(T).select("coach_id,submitted_at,submission").not("submitted_at", "is", null).order("submitted_at", { ascending: false });
  if (error) throw new Error("db");
  const seen = new Set(), out = [];
  for (const r of data || []) {
    if (seen.has(r.coach_id) || !r.submission) continue;
    seen.add(r.coach_id);
    out.push({ coachId: r.coach_id, submittedAt: r.submitted_at, submission: r.submission });
  }
  return out;
}

// Public lookup: the active link row for a token, else null.
export async function resolveLink(token, { touch = false } = {}) {
  if (!TOKEN.test(token)) return null;
  const sb = adminClient();
  const { data: row } = await sb.from(T).select("*").eq("token", token).maybeSingle();
  if (!activeRow(row)) return null;
  if (touch) sb.from(T).update({ last_viewed_at: new Date().toISOString() }).eq("token", token).then(() => {}, () => {});
  return row;
}

export function cleanSubmission(input) {
  const out = {};
  for (const k of Object.keys(FIELDS)) out[k] = clean(input && input[k], FIELDS[k]);
  return out;
}

export async function saveSubmission(token, input) {
  const row = await resolveLink(token);
  if (!row) return null;
  const sub = cleanSubmission(input);
  const at = new Date().toISOString();
  const { error } = await adminClient().from(T).update({ submission: sub, submitted_at: at }).eq("token", token);
  if (error) throw new Error("db");
  return { submission: sub, submittedAt: at };
}
