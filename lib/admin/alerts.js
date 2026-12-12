// Lockout alert emails. Sent through Resend's HTTP API (no extra dependency).
// Env (all server-only): RESEND_API_KEY, ALERT_FROM (a verified sender, e.g.
// "CODA Security <alerts@yourdomain>"), CIM_ALERT_EMAIL (Coach In Mind's inbox).
// Full Admins (and the MF Admins of the affected federation) are added from the
// optional `email` on their admin record. Never includes a PIN. A failure to
// send never blocks or changes a sign-in result.
const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const isEmail = (e) => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());

export function alertRecipients(admins, mfs) {
  const out = new Set();
  const cim = process.env.CIM_ALERT_EMAIL;
  if (cim) cim.split(",").map((x) => x.trim()).filter(isEmail).forEach((x) => out.add(x));
  for (const a of admins || []) {
    if (!isEmail(a.email)) continue;
    if (a.role === "master") out.add(a.email.trim());
    else if (a.role === "lead" && (a.memberFederations || []).some((m) => (mfs || []).includes(m))) out.add(a.email.trim());
  }
  return [...out];
}

// what: "Admin" | "CET"; who: the account name; mfs: affected federation keys (may be empty); ip: caller address.
export async function sendLockoutAlert({ what, who, mfs = [], admins = [], ip = "", minutes = 30 }) {
  const key = process.env.RESEND_API_KEY, from = process.env.ALERT_FROM;
  const to = alertRecipients(admins, mfs);
  if (!key || !from || !to.length) { console.warn("[alerts] lockout not emailed (email not configured or no recipients)"); return false; }
  const when = new Date().toLocaleString("en-GB", { timeZone: "Australia/Melbourne", dateStyle: "medium", timeStyle: "short" });
  const html = `<p><b>CODA security alert</b></p><p>The ${esc(what)} account <b>${esc(who)}</b> has been locked for ${minutes} minutes after repeated wrong PIN attempts.</p>
<p>Time: ${esc(when)} (Melbourne)<br>Source address: ${esc(ip) || "unknown"}</p>
<p>If this is a real person who is stuck, a Full Admin or MF Admin can unlock them now (Admin settings, Activity log, Locked accounts). If this was the account holder, no action is needed. If not, someone may be guessing PINs: reset that PIN in CODA and contact Coach In Mind.</p>`;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch("https://api.resend.com/emails", { method: "POST", signal: ctl.signal, headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject: `CODA security alert: ${what} lockout (${who})`, html }) });
    clearTimeout(t);
    if (!res.ok) console.warn("[alerts] email provider refused", res.status);
    return res.ok;
  } catch (e) { console.warn("[alerts] email failed"); return false; }
}
