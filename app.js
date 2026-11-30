// Search, category filter and sorting over the tool rows. No tracking, no network requests.
(() => {
  const list = document.getElementById("list")
  if (!list) return
  const rows = [...list.querySelectorAll(":scope > .row")]
  const q = document.getElementById("q")
  const topQ = document.querySelector(".top-search input")
  const sort = document.getElementById("sort")
  const shown = document.getElementById("shown")
  const none = document.getElementById("noresults")
  const warnSlot = list.querySelector(".warn-slot")
  const onHome = location.pathname === "/" || location.pathname.endsWith("/index.html")
  let cat = onHome ? (new URLSearchParams(location.search).get("cat") || "all") : null
  const adult = ["gambling-reviews", "case-sites", "betting"]

  const apply = () => {
    const text = ((q && q.value) || (topQ && topQ.value) || "").toLowerCase().trim()
    const terms = text.split(/\s+/).filter(Boolean)
    let n = 0
    for (const r of rows) {
      const hit = terms.every(t => r.dataset.search.includes(t)) && (!cat || cat === "all" || r.dataset.cat === cat)
      r.hidden = !hit
      if (hit) n++
    }
    if (shown) shown.textContent = `${n} tool${n === 1 ? "" : "s"}`
    if (none) none.hidden = n > 0
    if (warnSlot) warnSlot.hidden = !adult.includes(cat)
    if (onHome) {
      const url = new URL(location.href)
      text ? url.searchParams.set("q", text) : url.searchParams.delete("q")
      cat && cat !== "all" ? url.searchParams.set("cat", cat) : url.searchParams.delete("cat")
      history.replaceState(null, "", url)
    }
  }
  const resort = () => {
    const by = sort ? sort.value : "popular"
    const key = {
      popular: (a, b) => b.dataset.score - a.dataset.score || a.dataset.order - b.dataset.order,
      az: (a, b) => a.dataset.name.localeCompare(b.dataset.name),
      curated: (a, b) => a.dataset.order - b.dataset.order,
    }[by]
    rows.sort(key).forEach(r => list.appendChild(r))
  }

  // Sidebar: filter in place on the homepage; normal links elsewhere
  if (onHome) {
    document.querySelectorAll(".side-item[data-filter]").forEach(a => a.addEventListener("click", e => {
      e.preventDefault()
      cat = a.dataset.filter
      document.querySelectorAll(".side-item").forEach(x => x.classList.toggle("on", x === a))
      apply()
      list.scrollIntoView({ behavior: "smooth", block: "start" })
    }))
    if (cat !== "all") document.querySelectorAll(".side-item").forEach(x => x.classList.toggle("on", x.dataset.filter === cat))
  }

  // Search boxes: the big one on the homepage, the header one everywhere (header submits to home elsewhere)
  const initial = new URLSearchParams(location.search).get("q")
  if (initial) { if (q) q.value = initial; if (topQ) topQ.value = initial }
  q && q.addEventListener("input", () => { if (topQ) topQ.value = q.value; apply() })
  if (topQ && onHome) {
    topQ.form.addEventListener("submit", e => { e.preventDefault(); apply(); list.scrollIntoView({ behavior: "smooth" }) })
    topQ.addEventListener("input", () => { if (q) q.value = topQ.value; apply() })
  }
  document.querySelectorAll("[data-chip]").forEach(b => b.addEventListener("click", () => { q.value = b.dataset.chip; if (topQ) topQ.value = q.value; apply(); list.scrollIntoView({ behavior: "smooth" }) }))
  q && q.form.addEventListener("submit", e => { e.preventDefault(); apply(); list.scrollIntoView({ behavior: "smooth" }) })
  sort && sort.addEventListener("change", () => { resort(); apply() })
  document.addEventListener("keydown", e => {
    if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); (q || topQ).focus() }
  })
  apply()
})()
