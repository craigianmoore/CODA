// "Who is signed in" for CODA. The browser sends a heartbeat about once a minute
// while a signed-in tab is open and visible; a person counts as online if the last
// heartbeat is under ONLINE_MS old. Client-reported (the server cannot prove who
// is at the keyboard), so it is a good guide rather than proof. Server-only table.
import { adminClient, norm } from "./server";

export const ONLINE_MS = 3 * 60 * 1000;        // 3 missed heartbeats = gone
export const SAME_VISIT_MS = 10 * 60 * 1000;   // a gap longer than this starts a new "since"
export const KEEP_MS = 24 * 60 * 60 * 1000;
const T = "coda_presence";
const clip = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);

export async function beat({ who, role, signOut }) {
  const name = clip(who, 80), key = norm(name);
  if (!key) return;
  const sb = adminClient();
  if (signOut) { await sb.from(T).delete().eq("name_key", key); return; }
  const now = Date.now();
  const { data: prev } = await sb.from(T).select("first_seen,last_seen").eq("name_key", key).maybeSingle();
  const sameVisit = prev && now - new Date(prev.last_seen).getTime() < SAME_VISIT_MS;
  const { error } = await sb.from(T).upsert({
    name_key: key, who: name, role: clip(role, 20),
    first_seen: sameVisit ? prev.first_seen : new Date(now).toISOString(),
    last_seen: new Date(now).toISOString(),
  });
  if (error) throw new Error("db");
}

export async function listPresence() {
  const sb = adminClient();
  const cutoff = new Date(Date.now() - KEEP_MS).toISOString();
  sb.from(T).delete().lt("last_seen", cutoff).then(() => {}, () => {});
  const { data, error } = await sb.from(T).select("who,role,first_seen,last_seen").gte("last_seen", cutoff).order("last_seen", { ascending: false });
  if (error) throw new Error("db");
  const now = Date.now();
  const rows = (data || []).map(r => ({ who: r.who, role: r.role || "", since: r.first_seen, lastSeen: r.last_seen, online: now - new Date(r.last_seen).getTime() < ONLINE_MS }));
  return { online: rows.filter(r => r.online), recent: rows.filter(r => !r.online) };
}
