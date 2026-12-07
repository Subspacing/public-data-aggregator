// Cloudflare Pages Function: Data.gov catalog search, relayed server-side
// (Data.gov's API doesn't allow requests straight from other websites).
export async function onRequestGet({ request }) {
  const q = new URL(request.url).searchParams.get("q") || "";
  const upstream = `https://catalog.data.gov/api/3/action/package_search?q=${encodeURIComponent(q)}&rows=15`;
  try {
    const r = await fetch(upstream, { headers: { "User-Agent": "data-splicer (+https://data-splicer.pages.dev)", Accept: "application/json" } });
    return new Response(r.body, {
      status: r.status,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=1800" },
    });
  } catch (e) {
    return Response.json({ error: "Data.gov unreachable" }, { status: 502 });
  }
}
