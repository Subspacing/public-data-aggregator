// Cloudflare Pages Function: Data.gov catalog search, relayed server-side
// (Data.gov's API doesn't allow requests straight from other websites).
// Uses the catalog search API Data.gov introduced in its 2026 rebuild, and returns a simple list.
export async function onRequestGet({ request }) {
  const q = new URL(request.url).searchParams.get("q") || "";
  const upstream = `https://catalog.data.gov/search?q=${encodeURIComponent(q)}&per_page=15`;
  try {
    const r = await fetch(upstream, { headers: { "User-Agent": "data-splicer (+https://data-splicer.pages.dev)", Accept: "application/json" } });
    if (!r.ok) return Response.json({ error: `Data.gov answered HTTP ${r.status}` }, { status: 502 });
    const j = await r.json();
    const results = (j.results || []).map((x) => {
      const d = x.dcat || {};
      const dist = d.distribution || [];
      const csv = dist.find((k) => /csv/i.test(`${k.format || ""} ${k.mediaType || ""}`) || /\.csv(\?|$)/i.test(k.downloadURL || k.accessURL || ""));
      return {
        title: x.title || d.title,
        portal: "data.gov · " + (x.organization?.name || x.publisher || ""),
        desc: String(x.description || d.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
        updated: d.modified || x.last_harvested_date || "",
        link: x.slug ? `https://catalog.data.gov/dataset/${x.slug}` : (d.landingPage || ""),
        csv: csv ? (csv.downloadURL || csv.accessURL) : null,
      };
    });
    return Response.json({ results }, { headers: { "cache-control": "public, max-age=1800" } });
  } catch (e) {
    return Response.json({ error: "Data.gov unreachable" }, { status: 502 });
  }
}
