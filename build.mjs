// Builds the whole site into _site/ from sites.json:
//   index.html, c/<category>.html, t/<tool>.html, logos/, sitemap.xml, 404.html and the static pages.
// Comment and upvote counts come from GitHub Discussions (giscus) when GITHUB_TOKEN is set.
// Run: node build.mjs            (add --no-logos to skip fetching favicons)
import fs from "node:fs"
import path from "node:path"

const SITE = "https://cs2sites.github.io"
const REPO = "cs2sites/cs2sites.github.io"
const OUT = "_site"
const data = JSON.parse(fs.readFileSync("sites.json", "utf8"))
const GISCUS = fs.existsSync("giscus.json") ? JSON.parse(fs.readFileSync("giscus.json", "utf8")) : null
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const slugify = s => s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "site"
const host = u => new URL(u).hostname.replace(/^www\./, "")

const ICONS = { news: "📰", simulators: "🎁", stats: "📊", lookup: "🕵️", practice: "💣", team: "🎧", settings: "🎯", status: "🛰️", markets: "🛒", instant: "⚡", prices: "📈", skintools: "🔬", tradeups: "🔁", extras: "🖼️", community: "💬", "gambling-reviews": "⭐", "case-sites": "🎰", betting: "🎲" }
const GROUPS = [
  ["Play & improve", ["news", "stats", "lookup", "practice", "team", "settings", "status"]],
  ["Skins & trading", ["simulators", "markets", "instant", "prices", "skintools", "tradeups"]],
  ["Community", ["community", "extras"]],
  ["18+", ["gambling-reviews", "case-sites", "betting"]],
]

// ---- tools with stable slugs -------------------------------------------------
const used = new Set()
const tools = []
for (const c of data.categories) for (const it of c.items) {
  let s = slugify(it.name); if (used.has(s)) s = slugify(`${it.name}-${host(it.url)}`); used.add(s)
  tools.push({ ...it, slug: s, cat: c, order: tools.length, comments: 0, votes: 0 })
}
const bySlug = new Map(tools.map(t => [t.slug, t]))
const count = tools.length
const relFor = t => (t.nofollow ?? t.cat.nofollowDefault) ? "nofollow noopener" : "noopener"
const year = data.updated.slice(0, 4)
const updated = new Date(data.updated + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })

// ---- comment + upvote counts from GitHub Discussions (giscus) -----------------
if (process.env.GITHUB_TOKEN && GISCUS) {
  try {
    const [owner, name] = REPO.split("/")
    let after = null
    do {
      const res = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, "Content-Type": "application/json", "User-Agent": "cs2sites-build" },
        body: JSON.stringify({ query: `query($o:String!,$n:String!,$c:ID!,$a:String){repository(owner:$o,name:$n){discussions(first:100,after:$a,categoryId:$c){pageInfo{hasNextPage endCursor}nodes{title comments{totalCount} reactions{totalCount}}}}}`, variables: { o: owner, n: name, c: GISCUS.categoryId, a: after } }),
      })
      const json = await res.json()
      const d = json.data?.repository?.discussions
      if (!d) break
      for (const n of d.nodes) {
        const m = n.title.replace(/^\//, "").match(/^t\/(.+)\.html$/)
        const t = m && bySlug.get(m[1])
        if (t) { t.comments = n.comments.totalCount; t.votes = n.reactions.totalCount }
      }
      after = d.pageInfo.hasNextPage ? d.pageInfo.endCursor : null
    } while (after)
  } catch (e) { console.log("discussion counts skipped:", e.message) }
}

// ---- logos ------------------------------------------------------------------
fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(path.join(OUT, "logos"), { recursive: true })
// Logos come from each site's own icon tags (so they're always current), with Google's favicon cache as a fallback.
// Only raster images are kept (PNG, ICO, JPEG, WebP, GIF); SVGs are skipped because they could carry scripts.
const haveLogo = new Map() // slug -> file name
const UA = { "User-Agent": "Mozilla/5.0 (compatible; cs2sites-build; +https://cs2sites.github.io/)" }
const sniff = b => b.subarray(1, 4).toString() === "PNG" ? "png" : (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) ? "ico" : (b[0] === 0xff && b[1] === 0xd8) ? "jpg" : (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") ? "webp" : b.subarray(0, 3).toString() === "GIF" ? "gif" : null
async function grab(url) {
  const res = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(8000) })
  if (!res.ok) return null
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 100 || buf.length > 400_000) return null
  const ext = sniff(buf)
  return ext ? { buf, ext } : null
}
async function siteIcons(t) {
  const out = []
  try {
    const res = await fetch(t.url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(8000) })
    const html = (await res.text()).slice(0, 300_000)
    for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
      const tag = m[0]
      const rel = (tag.match(/\brel=["']?([^"'>]+)/i) || [])[1]?.toLowerCase() || ""
      if (!/\b(icon|apple-touch-icon)\b/.test(rel)) continue
      const href = (tag.match(/\bhref=["']?([^"' >]+)/i) || [])[1]
      if (!href || /\.svg(\?|$)/i.test(href) || /svg/i.test(tag.match(/\btype=["']?([^"'>]+)/i)?.[1] || "")) continue
      const size = Number((tag.match(/\bsizes=["']?(\d+)x\d+/i) || [])[1] || (rel.includes("apple") ? 180 : 32))
      // Prefer ~96–192px; penalise tiny and huge icons
      const score = size >= 64 && size <= 256 ? 300 - Math.abs(size - 128) : size > 256 ? 100 : size
      out.push({ url: new URL(href.replace(/&amp;/g, "&"), res.url).href, score })
    }
    out.sort((a, b) => b.score - a.score)
    out.push({ url: new URL("/favicon.ico", res.url).href, score: 0 })
  } catch {}
  return out
}
if (!process.argv.includes("--no-logos")) {
  let i = 0
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < tools.length) {
      const t = tools[i++]
      let got = null
      for (const c of (await siteIcons(t)).slice(0, 4)) { try { got = await grab(c.url) } catch {} if (got) break }
      if (!got) { try { got = await grab(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host(t.url))}&sz=64`) } catch {} }
      if (got) { const name = `${t.slug}.${got.ext}`; fs.writeFileSync(path.join(OUT, "logos", name), got.buf); haveLogo.set(t.slug, name) }
    }
  }))
}
const logo = (t, size = 40) => haveLogo.has(t.slug)
  ? `<img src="/logos/${haveLogo.get(t.slug)}" alt="${esc(t.name)} logo" width="${size}" height="${size}" loading="lazy">`
  : `<span class="letter" style="width:${size}px;height:${size}px">${esc(t.name[0].toUpperCase())}</span>`

// ---- layout -----------------------------------------------------------------
const header = (q = "") => `<header class="top"><div class="wrap bar">
<a class="brand" href="/"><span class="brand-mark">CS2</span>Sites</a>
<form class="top-search" action="/" role="search"><input name="q" type="search" value="${esc(q)}" placeholder="Search CS2 sites (/)" aria-label="Search CS2 sites"></form>
<nav><a href="/#browse">Categories</a><a href="/about.html">About</a></nav>
<div class="top-right"><a class="btn-outline" href="https://github.com/${REPO}" rel="noopener">GitHub</a><a class="btn-primary" href="/submit.html">Add a site</a></div>
</div></header>`
const footer = `<footer class="foot"><div class="wrap">
<div class="foot-links"><a href="/">Directory</a><a href="/#browse">Categories</a><a href="/submit.html">Add a site</a><a href="/about.html">About</a><a href="/terms.html">Terms &amp; privacy</a><a href="https://github.com/${REPO}">GitHub</a></div>
<p>CS2 Sites is an independent, community-run directory of Counter-Strike 2 websites and tools. Not affiliated with Valve. Counter-Strike is a trademark of Valve Corporation. Listing a site isn't an endorsement.</p>
</div></footer>`
const page = ({ title, description, canonical, body, jsonld = null }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${SITE}${canonical}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${SITE}${canonical}">
<meta property="og:image" content="${SITE}/hero.webp">
<meta property="og:type" content="website">
<meta name="theme-color" content="#ffffff">
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%230b6bff'/%3E%3Ctext x='16' y='21' font-size='12' font-family='Arial' font-weight='800' text-anchor='middle' fill='white'%3ECS2%3C/text%3E%3C/svg%3E">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : ""}
</head>
<body>
${header()}
${body}
${footer}
<script src="/app.js" defer></script>
</body>
</html>
`
const write = (rel, html) => { const f = path.join(OUT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html) }
const warn = `<div class="warn"><strong>18+ only.</strong> Gambling and betting sites are listed because people search for them, not as a recommendation. They run a house edge, so on average you lose money. Need help? <a href="https://www.begambleaware.org/" rel="nofollow noopener">BeGambleAware</a>.</div>`
const catLabel = c => c.short.replace(/\s*\(18\+\)/, "")

// One StackShare-style row per tool
const row = t => `<article class="row" data-cat="${t.cat.id}" data-name="${esc(t.name.toLowerCase())}" data-score="${t.comments * 2 + t.votes}" data-order="${t.order}" data-search="${esc(`${t.name} ${t.description} ${t.use || ""} ${t.cat.title} ${host(t.url)}`.toLowerCase())}">
<div class="row-main">
<a class="row-logo" href="/t/${t.slug}.html" tabindex="-1">${logo(t, 40)}</a>
<div class="row-info">
<div class="row-title"><a class="row-name" href="/t/${t.slug}.html">${esc(t.name)}</a><a class="ext" href="${esc(t.url)}" rel="${relFor(t)}" target="_blank" aria-label="Open ${esc(t.name)}">↗</a><a class="tag" href="/c/${t.cat.id}.html">${ICONS[t.cat.id] || ""} ${esc(catLabel(t.cat))}</a>${t.cat.adult ? `<span class="tag adult">18+</span>` : ""}</div>
<p class="row-desc">${esc(t.description)}</p>
<div class="row-actions"><a class="btn-primary sm" href="${esc(t.url)}" rel="${relFor(t)}" target="_blank">Visit ↗</a><a class="link" href="/t/${t.slug}.html">Details</a><a class="link" href="/t/${t.slug}.html#alternatives">Alternatives</a></div>
</div>
<div class="row-stats"><a class="stat" href="/t/${t.slug}.html#comments" title="Comments"><span class="stat-ico">💬</span><b>${t.comments}</b></a><a class="stat" href="/t/${t.slug}.html#comments" title="Upvotes"><span class="stat-ico">▲</span><b>${t.votes}</b></a></div>
</div>
<div class="row-strip">${t.use ? `<span>✓ ${esc(t.use)}</span>` : ""}<span>🌐 ${esc(host(t.url))}</span>${t.addedBy ? `<span>Community pick</span>` : ""}</div>
</article>`

const sidebar = active => `<aside class="side" aria-label="Categories">
<p class="side-title">Categories</p>
<a class="side-item${active === "all" ? " on" : ""}" href="/" data-filter="all"><span>All</span><b>${count}</b></a>
${GROUPS.map(([g, ids]) => `<p class="side-group">${esc(g)}</p>${ids.map(id => { const c = data.categories.find(x => x.id === id); return c ? `<a class="side-item${active === id ? " on" : ""}" href="/c/${id}.html" data-filter="${id}"><span>${esc(catLabel(c))}</span><b>${c.items.length}</b></a>` : "" }).join("")}`).join("\n")}
</aside>`
const toolbar = (heading) => `<div class="toolbar">
<div class="tabs"><a class="on" href="/">🧰 Tools</a><a href="/#browse">🗂 Categories</a><a href="/submit.html">✚ Submit</a></div>
<div class="tools-right"><span class="muted small" id="shown">${heading}</span><select id="sort" aria-label="Sort"><option value="popular">🔥 Popular</option><option value="az">A–Z</option><option value="curated">Curated</option></select><a class="btn-primary" href="/submit.html">＋ List a site</a></div>
</div>`

// ---- homepage ---------------------------------------------------------------
const tiles = data.categories.map(c => `<a class="tile" href="/c/${c.id}.html"><span class="tile-ico">${ICONS[c.id] || "•"}</span><span><b>${esc(catLabel(c))}</b><small>${c.items.length} tools</small></span></a>`).join("")
const sortedHome = [...tools].sort((a, b) => (b.comments * 2 + b.votes) - (a.comments * 2 + a.votes) || a.order - b.order)
write("index.html", page({
  title: `CS2 Sites: The Best Counter-Strike 2 Websites and Tools (${year})`,
  description: `Discover ${count} Counter-Strike 2 websites and tools players use: case opening simulators, stats and demo review, lineups, crosshair tools, skin markets, price trackers, float checkers and more. Open directory, anyone can add a site.`,
  canonical: "/",
  jsonld: { "@context": "https://schema.org", "@type": "WebSite", name: "CS2 Sites", url: `${SITE}/`, potentialAction: { "@type": "SearchAction", target: `${SITE}/?q={search_term_string}`, "query-input": "required name=search_term_string" } },
  body: `<main class="wrap">
<section class="hero-card">
<h1>Discover the best CS2 sites &amp; tools players actually use</h1>
<p class="hero-sub">${count} Counter-Strike 2 websites in ${data.categories.length} categories, from case simulators to float checkers. Open to everyone.</p>
<form class="hero-search" action="/" role="search"><span>⌕</span><input id="q" name="q" type="search" placeholder="Search ${count} tools… float checker, lineups, case simulator" autocomplete="off" aria-label="Search CS2 tools"><kbd>/</kbd></form>
<div class="hero-chips">${["case simulator", "float checker", "lineups", "crosshair", "trade-up", "cheater check", "price tracker"].map(c => `<button type="button" data-chip="${esc(c)}">${esc(c)}</button>`).join("")}</div>
</section>
${toolbar(`${count} tools`)}
<div class="layout">
${sidebar("all")}
<section class="list" id="list" aria-label="CS2 tools">
<div class="warn-slot" hidden>${warn}</div>
<p id="noresults" class="empty" hidden>No tools match. <a href="/submit.html">Know one? Add it.</a></p>
${sortedHome.map(row).join("\n")}
</section>
</div>
<section id="browse" class="browse"><h2>Browse by category</h2><div class="tiles">${tiles}</div></section>
<section class="cta"><h2>Built something for CS2 players?</h2><p>List it for free. One listing per domain, checked automatically, live in minutes.</p><a class="btn-primary lg" href="/submit.html">＋ Add your site</a></section>
</main>`,
}))

// ---- category pages ---------------------------------------------------------
for (const c of data.categories) {
  const list = tools.filter(t => t.cat === c).sort((a, b) => (b.comments * 2 + b.votes) - (a.comments * 2 + a.votes) || a.order - b.order)
  const t1 = c.title.startsWith("CS2") ? c.title : `CS2 ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}`
  write(`c/${c.id}.html`, page({
    title: `Best ${t1} (${year}) | CS2 Sites`,
    description: `${list.length} ${c.title.toLowerCase()} for Counter-Strike 2 in one place: ${list.slice(0, 4).map(t => t.name).join(", ")} and more.`,
    canonical: `/c/${c.id}.html`,
    jsonld: { "@context": "https://schema.org", "@type": "ItemList", name: c.title, numberOfItems: list.length, itemListElement: list.map((t, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/t/${t.slug}.html`, name: t.name })) },
    body: `<main class="wrap">
<section class="page-head"><p class="crumbs"><a href="/">CS2 Sites</a> / ${esc(catLabel(c))}</p><h1>${ICONS[c.id] || ""} Best ${esc(t1)}</h1><p class="hero-sub">${esc(c.intro || `Every ${c.title.toLowerCase()} site worth knowing about, with what each one is best at.`)}</p></section>
${toolbar(`${list.length} tools`)}
<div class="layout">
${sidebar(c.id)}
<section class="list" id="list">${c.adult ? warn : ""}${list.map(row).join("\n")}</section>
</div>
</main>`,
  }))
}

// ---- tool pages -------------------------------------------------------------
const giscus = GISCUS ? `<script src="https://giscus.app/client.js" data-repo="${GISCUS.repo}" data-repo-id="${GISCUS.repoId}" data-category="${GISCUS.category}" data-category-id="${GISCUS.categoryId}" data-mapping="pathname" data-strict="1" data-reactions-enabled="1" data-emit-metadata="0" data-input-position="top" data-theme="light" data-lang="en" data-loading="lazy" crossorigin="anonymous" async></script>` : `<p class="muted">Comments are coming soon.</p>`
for (const t of tools) {
  const alts = tools.filter(o => o.cat === t.cat && o !== t)
  write(`t/${t.slug}.html`, page({
    title: `${t.name} – ${catLabel(t.cat)} for CS2: reviews & ${alts.length} alternatives | CS2 Sites`,
    description: `${t.description} See what ${t.name} is good for, compare ${alts.length} alternatives and read what CS2 players say.`,
    canonical: `/t/${t.slug}.html`,
    jsonld: { "@context": "https://schema.org", "@type": "WebPage", name: t.name, about: { "@type": "WebSite", name: t.name, url: t.url }, breadcrumb: { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "CS2 Sites", item: `${SITE}/` }, { "@type": "ListItem", position: 2, name: catLabel(t.cat), item: `${SITE}/c/${t.cat.id}.html` }, { "@type": "ListItem", position: 3, name: t.name }] } },
    body: `<main class="wrap">
<p class="crumbs top-crumbs"><a href="/">CS2 Sites</a> / <a href="/c/${t.cat.id}.html">${esc(catLabel(t.cat))}</a> / ${esc(t.name)}</p>
<div class="layout tool-layout">
<section class="tool-main">
<div class="card tool-card">
<div class="tool-top"><span class="tool-logo">${logo(t, 64)}</span><div><h1>${esc(t.name)}</h1><p class="muted">${esc(host(t.url))}</p><a class="tag" href="/c/${t.cat.id}.html">${ICONS[t.cat.id] || ""} ${esc(catLabel(t.cat))}</a>${t.cat.adult ? ` <span class="tag adult">18+</span>` : ""}</div></div>
${t.cat.adult ? warn : ""}
<p class="tool-desc">${esc(t.description)}</p>
${t.use ? `<p><strong>Use it for:</strong> ${esc(t.use)}.</p>` : ""}
<div class="row-actions"><a class="btn-primary" href="${esc(t.url)}" rel="${relFor(t)}" target="_blank">Visit ${esc(host(t.url))} ↗</a><a class="link" href="#alternatives">Alternatives</a><a class="link" href="#comments">Discussion</a></div>
</div>
${alts.length ? `<h2 id="alternatives" class="sec">Alternatives to ${esc(t.name)}</h2><div class="list">${alts.map(row).join("\n")}</div>` : ""}
<h2 id="comments" class="sec">What players say about ${esc(t.name)}</h2>
<div class="card">${giscus}<p class="muted small">Sign in with GitHub to comment or upvote. Comments are public.</p></div>
</section>
<aside class="tool-side">
<div class="card"><p class="side-title">Quick facts</p>
<dl class="facts"><dt>Website</dt><dd><a href="${esc(t.url)}" rel="${relFor(t)}" target="_blank">${esc(host(t.url))}</a></dd><dt>Category</dt><dd><a href="/c/${t.cat.id}.html">${esc(catLabel(t.cat))}</a></dd><dt>Comments</dt><dd>${t.comments}</dd><dt>Upvotes</dt><dd>${t.votes}</dd></dl>
<p class="muted small">CS2 Sites isn't affiliated with ${esc(t.name)}. <a href="https://github.com/${REPO}/issues/new?template=report.yml&amp;url=${encodeURIComponent(t.url)}">Report this listing</a>.</p></div>
</aside>
</div>
</main>`,
  }))
}

// ---- static pages: swap in shared header/footer ------------------------------
for (const f of ["about.html", "submit.html", "terms.html"]) {
  let html = fs.readFileSync(f, "utf8")
  html = html.replace(/<header class="site">[\s\S]*?<\/header>/, header()).replace(/<footer class="site">[\s\S]*?<\/footer>/, footer).replace(/href="style\.css"/, 'href="/style.css"').replace(/<main class="wrap page">/, '<main class="wrap page card">')
  write(f, html)
}
for (const f of ["style.css", "app.js", "robots.txt", "hero.webp"]) fs.copyFileSync(f, path.join(OUT, f))

// ---- sitemap / 404 ----------------------------------------------------------
const urls = ["/", "/submit.html", "/about.html", ...data.categories.map(c => `/c/${c.id}.html`), ...tools.map(t => `/t/${t.slug}.html`)]
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${SITE}${u}</loc><lastmod>${data.updated}</lastmod></url>`).join("\n")}\n</urlset>\n`)
write("404.html", page({ title: "Page not found | CS2 Sites", description: "This page doesn't exist.", canonical: "/404.html", body: `<main class="wrap"><section class="page-head"><h1>Page not found</h1><p class="hero-sub">That page doesn't exist (any more). <a href="/">Back to the directory</a>.</p></section></main>` }))
console.log(`Built ${count} tools, ${data.categories.length} categories, ${urls.length} URLs, ${haveLogo.size} logos → ${OUT}/`)
