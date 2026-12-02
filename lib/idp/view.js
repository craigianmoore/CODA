// The page a coach sees when they open their IDP link. Plain HTML + CSS, no scripts:
// the form posts back to the same address and the server redirects to a "saved" view.
import { FIELDS } from "./links";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Melbourne" }); } catch { return ""; } };
const fmtDateTime = (iso) => { try { return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Australia/Melbourne" }); } catch { return ""; } };

const CSS = `
:root{--amber:#b45309;--amber-bg:#fff7ed;--amber-line:#fdba74;--blue:#004890;--ink:#0f172a;--mut:#64748b;--line:#dbe3ee;--bg:#f3f6fb;--card:#fff;--ok:#15803d}
@media (prefers-color-scheme:dark){:root{--amber:#fbbf24;--amber-bg:#2a2110;--amber-line:#7c5a1a;--ink:#e5ecf6;--mut:#9fb0c6;--line:#2a3a52;--bg:#0c1522;--card:#13202f;--blue:#6aa9ff;--ok:#4ade80}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.wrap{max-width:720px;margin:0 auto;padding:16px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}
.top{background:#004890;color:#fff;border-radius:14px;padding:18px 18px 16px;margin:12px 0 14px}
.top small{opacity:.85;letter-spacing:.06em;text-transform:uppercase;font-size:12px}.top h1{margin:4px 0 2px;font-size:22px;line-height:1.25}.top p{margin:0;opacity:.92;font-size:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:14px}
.card.plan{background:var(--amber-bg);border-color:var(--amber-line);border-left:6px solid var(--amber)}.card.plan h2{color:var(--amber)}.card.plan textarea{background:var(--card);border-color:var(--amber-line)}.card.plan input:focus,.card.plan textarea:focus{outline-color:color-mix(in srgb,var(--amber) 40%,transparent);border-color:var(--amber)}.together{margin:6px 0 10px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--amber) 14%,var(--card));border:1px solid var(--amber-line);font-weight:600;font-size:14px}
.card h2{margin:0 0 2px;font-size:17px}.hint{margin:0 0 10px;color:var(--mut);font-size:14px}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 4px}
input[type=text],textarea{width:100%;font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px}
textarea{min-height:120px;resize:vertical}
input:focus,textarea:focus{outline:3px solid color-mix(in srgb,var(--blue) 35%,transparent);border-color:var(--blue)}
.grid{display:grid;gap:0 12px;grid-template-columns:1fr 1fr}@media(max-width:560px){.grid{grid-template-columns:1fr}}
.name{font-weight:700;font-size:18px;margin:0}.sub{color:var(--mut);font-size:14px;margin:0}
button{font:inherit;font-weight:700;background:var(--blue);color:#fff;border:0;border-radius:12px;padding:14px 18px;min-height:48px;width:100%;cursor:pointer}
@media (prefers-color-scheme:dark){button{color:#06121f}}
.ok{background:color-mix(in srgb,var(--ok) 14%,var(--card));border:1px solid color-mix(in srgb,var(--ok) 45%,var(--line));border-radius:12px;padding:12px 14px;margin-bottom:14px;font-weight:600}
.foot{color:var(--mut);font-size:13px;margin-top:10px;text-align:center}`;

const HEAD = (title) => `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">`;
const TAIL = `</div></body></html>`;

function field(name, label, value, { area = false, hint = "", ph = "" } = {}) {
  const max = FIELDS[name];
  return `<label for="${name}">${esc(label)}</label>${hint ? `<p class="hint" style="margin:0 0 6px">${esc(hint)}</p>` : ""}` +
    (area
      ? `<textarea id="${name}" name="${name}" maxlength="${max}" placeholder="${esc(ph)}">${esc(value)}</textarea>`
      : `<input type="text" id="${name}" name="${name}" maxlength="${max}" value="${esc(value)}" autocomplete="off" placeholder="${esc(ph)}">`);
}

export function renderIdpPage(row, { saved = false } = {}) {
  const s = row.submission || {};
  const course = row.level ? `${row.level} · ` : "";
  let h = HEAD("Coach Development Plan") + `<div class="top"><small>Football Australia · Coach Education</small><h1>Coach Development Plan</h1><p>${esc(course)}Individual Development Plan</p></div>`;
  if (saved) h += `<div class="ok" role="status">Thank you. Your plan has been saved and your coach educator can now see it. You can come back to this link and change it any time before ${esc(fmtDate(row.expires_at))}.</div>`;
  h += `<form method="post" action="">`;
  h += `<div class="card"><p class="name">${esc(row.coach_name || "Coach")}</p>${row.club ? `<p class="sub">${esc(row.club)}</p>` : ""}`
    + `<div class="grid"><div>${field("team", "Team", s.team != null ? s.team : row.club)}</div><div>${field("yearsCoaching", "Years coaching", s.yearsCoaching)}</div>`
    + `<div>${field("qualifications", "Qualifications", s.qualifications != null ? s.qualifications : row.level)}</div><div>${field("mentor", "Mentor", s.mentor)}</div></div></div>`;
  h += `<div class="card"><h2>Strengths</h2><p class="hint">What you do well as a coach. One point per line.</p>`
    + field("strengths", "My strengths", s.strengths, { area: true, ph: "e.g. Clear, simple communication with players" }) + `</div>`;
  h += `<div class="card"><h2>Performance gap</h2><p class="hint">Areas you want to develop. One point per line.</p>`
    + field("performanceGap", "Areas I want to develop", s.performanceGap, { area: true, ph: "e.g. Being more concise when giving instructions" }) + `</div>`;
  h += `<div class="card plan"><h2>Goals / plan</h2><p class="together">Complete this section together with your Coach Education Tutor (CET).</p><p class="hint">What you will do about it, and by when. One point per line.</p>`
    + field("goalsPlan", "My goals and plan", s.goalsPlan, { area: true, ph: "e.g. Review one session video with my mentor each month" }) + `</div>`;
  h += `<button type="submit">${row.submitted_at ? "Save my changes" : "Save my plan"}</button>`;
  h += `<p class="foot">${row.submitted_at ? `Last saved ${esc(fmtDateTime(row.submitted_at))}. ` : ""}Only you and your coach educators can see this. Please don't share this link.</p></form>` + TAIL;
  return h;
}

export function renderIdpUnavailable() {
  return HEAD("Link not available") + `<div class="top"><small>Football Australia · Coach Education</small><h1>This link isn't available</h1><p>It may have expired or been turned off.</p></div><div class="card"><p>Please ask your coach educator for a new Coach Development Plan link.</p></div>` + TAIL;
}
