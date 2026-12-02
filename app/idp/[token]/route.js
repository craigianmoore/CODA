import { resolveLink, saveSubmission, FIELDS } from "../../../lib/idp/links";
import { renderIdpPage, renderIdpUnavailable } from "../../../lib/idp/view";
import { sameOrigin } from "../../../lib/admin/server";

export const dynamic = "force-dynamic";
const HEAD = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
// Browsers send "Origin: null" on a form POST when the page's Referrer-Policy is no-referrer, so
// sameOrigin() alone refuses the coach's own form. Fetch Metadata tells us it really was this site.
function postAllowed(request) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  return sameOrigin(request);
}
const gone = () => new Response(renderIdpUnavailable(), { status: 404, headers: HEAD });

export async function GET(request, { params }) {
  const { token } = await params;
  let row = null;
  try { row = await resolveLink(token, { touch: true }); } catch {}
  if (!row) return gone();
  const saved = new URL(request.url).searchParams.get("saved") === "1";
  return new Response(renderIdpPage(row, { saved }), { headers: HEAD });
}

export async function POST(request, { params }) {
  const { token } = await params;
  if (!postAllowed(request)) return new Response("Cross-origin request refused.", { status: 403 });
  let input = {};
  try {
    const fd = await request.formData();
    for (const k of Object.keys(FIELDS)) input[k] = fd.get(k);
  } catch { return new Response("Bad request.", { status: 400 }); }
  let ok = null;
  try { ok = await saveSubmission(token, input); } catch { return new Response("Could not save. Please try again.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
  if (!ok) return gone();
  const url = new URL(request.url);
  url.search = "?saved=1";
  return new Response(null, { status: 303, headers: { Location: url.pathname + url.search, "Cache-Control": "no-store" } });
}
