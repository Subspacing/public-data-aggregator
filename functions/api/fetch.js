// Cloudflare Pages Function: download a public data file for "Import from a link"
// when the source site blocks cross-site downloads. Limited to public-data hosts and 50 MB.
const ALLOWED = /\.(gov|us|edu|org|mil)$|(^|\.)zillowstatic\.com$|(^|\.)socrata\.com$|(^|\.)arcgis\.com$|(^|\.)githubusercontent\.com$/i;
const MAX = 50 * 1024 * 1024;

export async function onRequestGet({ request }) {
  const target = new URL(request.url).searchParams.get("url") || "";
  let u;
  try { u = new URL(target); } catch { return Response.json({ error: "Not a valid link" }, { status: 400 }); }
  if (u.protocol !== "https:" || !ALLOWED.test(u.hostname)) {
    return Response.json({ error: "Only https links to public-data sites (.gov, .us, .edu, .org and a few data hosts) can be relayed" }, { status: 403 });
  }
  const r = await fetch(u.toString(), { headers: { "User-Agent": "data-splicer (+https://data-splicer.pages.dev)" }, redirect: "follow" });
  const len = +(r.headers.get("content-length") || 0);
  if (len > MAX) return Response.json({ error: "File is larger than 50 MB" }, { status: 413 });
  return new Response(r.body, {
    status: r.status,
    headers: { "content-type": r.headers.get("content-type") || "text/plain", "cache-control": "public, max-age=3600" },
  });
}
