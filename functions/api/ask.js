// Cloudflare Pages Function: turn a plain-English question into a set of cards.
// Uses Cloudflare Workers AI (free daily allowance, no outside account). The model only PICKS cards from the
// list the page sends; it never writes numbers, and every id it returns is checked against that list.
const MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct-fp8"];

const SYSTEM = `You help people explore U.S. public data on a website made of "cards". You will get a question and a catalogue of cards.
Pick the cards that answer the question. Reply with ONLY a JSON object, no other text:
{"cards": ["id", ...], "counties": ["County name, State", ...], "say": "one short friendly sentence"}

Rules:
- Use only ids from the catalogue. Never invent ids.
- t.* ids are topics (the thing measured). p.* are places. g.* are groups (race, sex, industry, religion). y.all means all years.
- Pick 1 to 4 topics. Pick the closest topic if no exact one exists, and say so in "say".
- If the question names a place and says "compared to other states" or similar, include that place, p.us (the whole United States), and up to 2 neighboring or similar large states. Maximum 4 places.
- If it names no place, pick no places (the site then shows the whole U.S. or all states ranked).
- Only pick groups when the question mentions them (for example "white", "men", "Catholic", "farming").
- Counties go in "counties" as "Name County, State", not in cards.
- If nothing in the catalogue fits, return {"cards": [], "counties": [], "say": "what is missing, in plain words"}.
- "say" describes what the page will show, in plain words, with no numbers.
- Always look up every place name and every group word in the question and include its catalogue id. A question that names Oregon needs p.41 in "cards". One that says "white" needs the White group id. Do not return only the topic.

Examples (ids come from the catalogue you are given):
Question: How do Oregon's college graduates compare to other states?
{"cards": ["t.college_degree_share", "p.41", "p.us", "p.53", "p.06"], "counties": [], "say": "College degree share in Oregon next to the U.S., Washington and California."}
Question: white vs black violent crime in Texas
{"cards": ["t.crime_violent_rate", "g.race.white", "g.race.black", "p.48"], "counties": [], "say": "Violent crime in Texas, with White and Black shown separately."}
Question: Do farming states have more violent crime?
{"cards": ["t.crime_violent_rate", "t.gdp_industry_share", "g.industry.farming"], "counties": [], "say": "Violent crime next to how much of each state's economy is farming."}
Question: home values in Multnomah County
{"cards": ["t.zillow_home_value"], "counties": ["Multnomah County, Oregon"], "say": "Home values in Multnomah County."}`;

function parse(text) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) return Response.json({ error: "Not allowed" }, { status: 403 });
  if (!env.AI) return Response.json({ error: "ai_not_configured" }, { status: 503 });
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Bad request" }, { status: 400 }); }
  const q = String(body.q || "").trim().slice(0, 300);
  const catalogue = String(body.catalogue || "").slice(0, 20000);
  if (q.length < 3 || !catalogue) return Response.json({ error: "Bad request" }, { status: 400 });
  const known = new Set([...catalogue.matchAll(/^([tpgy]\.[^|\s]+)\|/gm)].map((x) => x[1]));
  const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: `Catalogue (id|label|extra):\n${catalogue}\n\nQuestion: ${q}` }];
  let out = null; const errs = [];
  for (const model of MODELS) {
    try {
      const r = await env.AI.run(model, { messages, max_tokens: 400, temperature: 0 });
      const text = r?.response ?? r?.result?.response ?? r?.choices?.[0]?.message?.content ?? (typeof r === "string" ? r : "");
      out = parse(typeof text === "string" ? text : JSON.stringify(text));
      if (out) break;
      errs.push(`${model}: unreadable answer: ${JSON.stringify(r).slice(0, 160)}`);
    } catch (e) { errs.push(`${model}: ${String(e && e.message || e).slice(0, 160)}`); }
  }
  if (!out) return Response.json({ error: "ai_failed", detail: errs.join(" || ").slice(0, 500) }, { status: 502 });
  if (body.debug) return Response.json({ raw: out, known: known.size, len: catalogue.length });
  const ids = [...new Set((Array.isArray(out.cards) ? out.cards : []).map(String).filter((id) => known.has(id)))].slice(0, 12);
  const counties = (Array.isArray(out.counties) ? out.counties : []).map(String).slice(0, 4);
  return Response.json({ cards: ids, counties, say: String(out.say || "").slice(0, 300) }, { headers: { "cache-control": "no-store" } });
}
