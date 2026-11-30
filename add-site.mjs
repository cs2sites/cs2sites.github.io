// Processes an "[Add site]" issue: validates it, adds it to sites.json, commits, and replies.
// Runs in GitHub Actions. Needs env: GITHUB_TOKEN, REPO, ISSUE_NUMBER, ISSUE_BODY, ISSUE_AUTHOR.
import fs from "node:fs"
import { execFileSync } from "node:child_process"

const { GITHUB_TOKEN, REPO, ISSUE_NUMBER, ISSUE_BODY = "", ISSUE_AUTHOR } = process.env
const MIN_ACCOUNT_AGE_DAYS = 7
const MAX_SITES_PER_USER = 3
const MAX_COMMUNITY_ADDS_PER_DAY = 25 // global cap, limits damage from spam waves
const api = async (path, opts = {}) => {
  const res = await fetch(`https://api.github.com${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "cs2sites-bot", ...(opts.headers || {}) },
  })
  if (!res.ok && res.status !== 422) throw new Error(`${opts.method || "GET"} ${path} -> ${res.status}`)
  return res.status === 204 ? null : res.json().catch(() => null)
}
const comment = body => api(`/repos/${REPO}/issues/${ISSUE_NUMBER}/comments`, { method: "POST", body: JSON.stringify({ body }) })
const ensureLabel = (name, color) => api(`/repos/${REPO}/labels`, { method: "POST", body: JSON.stringify({ name, color }) }).catch(() => {})
const setLabels = labels => api(`/repos/${REPO}/issues/${ISSUE_NUMBER}/labels`, { method: "PUT", body: JSON.stringify({ labels }) })
const closeIssue = reason => api(`/repos/${REPO}/issues/${ISSUE_NUMBER}`, { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: reason }) })

// --- parse the issue form ---------------------------------------------------
const field = label => {
  const m = ISSUE_BODY.match(new RegExp(`###\\s*${label}[^\\n]*\\n+([\\s\\S]*?)(?=\\n###\\s|$)`, "i"))
  const v = m ? m[1].trim() : ""
  return v === "_No response_" ? "" : v
}
// Plain text only: drop control, zero-width and bidi characters, angle brackets, backticks and shell metacharacters.
const clean = s => s
  .normalize("NFKC")
  .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g, "")
  .replace(/[<>`$\\{}|;]/g, "")
  .replace(/\s+/g, " ")
  .trim()
const name = clean(field("Site name"))
const rawUrl = field("Website URL").trim()
const categoryTitle = clean(field("Category"))
const description = clean(field("Short description"))
const use = clean(field("Use it for"))
const ticks = (ISSUE_BODY.match(/- \[x\]/gi) || []).length

// --- helpers ------------------------------------------------------------------
const MULTI_PART_TLDS = ["co.uk", "com.br", "com.au", "co.jp", "com.tr", "com.pl", "com.ua", "co.kr", "com.cn"]
const rootDomain = host => {
  const h = host.toLowerCase().replace(/^www\./, "")
  const parts = h.split(".")
  const lastTwo = parts.slice(-2).join(".")
  return MULTI_PART_TLDS.includes(lastTwo) ? parts.slice(-3).join(".") : lastTwo
}
const hasLink = s => /(https?:\/\/|www\.|\.[a-z]{2,}\/)/i.test(s)

const data = JSON.parse(fs.readFileSync("sites.json", "utf8"))
const problems = []
let fatal = false

// --- account checks (maintainers are exempt) ----------------------------------
const perm = await api(`/repos/${REPO}/collaborators/${ISSUE_AUTHOR}/permission`).catch(() => null)
const isMaintainer = perm && ["admin", "maintain", "write"].includes(perm.permission)
if (!isMaintainer) {
  const user = await api(`/users/${ISSUE_AUTHOR}`)
  const ageDays = (Date.now() - new Date(user.created_at).getTime()) / 86400000
  if (ageDays < MIN_ACCOUNT_AGE_DAYS) { problems.push(`Your GitHub account must be at least ${MIN_ACCOUNT_AGE_DAYS} days old to add a site (anti-spam).`); fatal = true }
  const mine = data.categories.flatMap(c => c.items).filter(i => i.addedBy === ISSUE_AUTHOR).length
  if (mine >= MAX_SITES_PER_USER) { problems.push(`Each person can add up to ${MAX_SITES_PER_USER} sites. You've reached the limit.`); fatal = true }
  const today = new Date().toISOString().slice(0, 10)
  const addedToday = data.categories.flatMap(c => c.items).filter(i => i.addedBy && i.added === today).length
  if (addedToday >= MAX_COMMUNITY_ADDS_PER_DAY) { problems.push("The directory has reached today's limit for new sites. Edit this issue tomorrow to try again."); }
}
if (!/^[\p{L}\p{N} .,'&!?+:()\-]+$/u.test(name || "-")) problems.push("Site name can only contain letters, numbers, spaces and basic punctuation.")

// --- field checks -------------------------------------------------------------
const category = data.categories.find(c => c.title.toLowerCase() === categoryTitle.toLowerCase())
if (!category) problems.push("Pick a category from the list.")
if (name.length < 2 || name.length > 40) problems.push("Site name must be 2–40 characters.")
if (description.length < 20 || description.length > 160) problems.push("Short description must be 20–160 characters.")
if (use && use.length > 60) problems.push("'Use it for' must be 60 characters or less.")
if (hasLink(name) || hasLink(description) || hasLink(use)) problems.push("Don't put links in the name or descriptions; only in the URL field.")
if (ticks < 3) problems.push("Please tick all three confirmation boxes.")

let url
try {
  url = new URL(rawUrl)
  if (url.protocol !== "https:") problems.push("The URL must start with https://")
  if (url.username || url.password) problems.push("The URL can't contain a username or password.")
  if (url.port) problems.push("The URL can't use a custom port.")
  if (/^(localhost|[\d.]+|\[.*\])$/i.test(url.hostname) || !url.hostname.includes(".")) problems.push("Use the site's real domain name, not an IP address.")
  if (url.href.length > 200) problems.push("The URL is too long. Use the homepage.")
  url.hash = ""
  url.search = ""
} catch { problems.push("The URL isn't valid. Use the full address, like https://example.com"); url = null }

// one listing per domain: no second page or subdomain of a listed site
if (url) {
  const root = rootDomain(url.hostname)
  const existing = data.categories.flatMap(c => c.items.map(i => ({ ...i, cat: c.title }))).find(i => rootDomain(new URL(i.url).hostname) === root)
  if (existing) { problems.push(`**${root}** is already listed (as "${existing.name}" in ${existing.cat}). The directory allows one listing per domain, so other pages or subdomains of the same site can't be added.`); fatal = true }
}

// the site has to load, and must not redirect to a different domain
if (url && !problems.length) {
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0 (compatible; cs2sites-checker; +https://cs2sites.github.io/)" } })
    const finalRoot = rootDomain(new URL(res.url).hostname)
    if (finalRoot !== rootDomain(url.hostname)) problems.push(`The URL redirects to a different site (${finalRoot}). Submit the final address instead.`)
    else if (res.status >= 400 && ![401, 403, 429, 503].includes(res.status)) problems.push(`The site returned an error (HTTP ${res.status}). Make sure it's online.`)
  } catch { problems.push("We couldn't reach the site. Make sure it's online and loads over HTTPS.") }
}

await ensureLabel("added", "2da44e")
await ensureLabel("needs-changes", "d29922")
await ensureLabel("rejected", "cf222e")

if (problems.length) {
  const list = problems.map(p => `- ${p}`).join("\n")
  if (fatal) {
    await comment(`Thanks for the submission! Unfortunately it can't be added:\n\n${list}\n\nSee the [rules](https://cs2sites.github.io/submit.html).`)
    await setLabels(["rejected"])
    await closeIssue("not_planned")
  } else {
    await comment(`Thanks! A few things need fixing before this can go live:\n\n${list}\n\n**Edit this issue** (the ··· menu → Edit) to fix them and it will be checked again automatically.`)
    await setLabels(["needs-changes"])
  }
  process.exit(0)
}

// --- add it -------------------------------------------------------------------
const item = { name, url: url.href, description }
if (use) item.use = use
if (category.nofollowDefault) item.nofollow = true
item.addedBy = ISSUE_AUTHOR
item.issue = Number(ISSUE_NUMBER)
item.added = new Date().toISOString().slice(0, 10)
category.items.push(item)
data.updated = item.added
fs.writeFileSync("sites.json", JSON.stringify(data, null, 2) + "\n")
// No shell anywhere: arguments are passed straight to the programs, so submitted text can't run commands.
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" })
run("git", ["config", "user.name", "cs2sites-bot"])
run("git", ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"])
run("git", ["add", "sites.json"])
run("git", ["commit", "-m", `Add site from issue #${Number(ISSUE_NUMBER)}`])
run("git", ["push"])

await comment(`✅ **${name}** has been added to **${category.title}**. It will be live on https://cs2sites.github.io/c/${category.id}.html within a few minutes, with its own page and comments.\n\nThanks for helping keep the CS2 directory complete! If something about the listing needs changing later, open a "Report or update a listing" issue.`)
await setLabels(["added"])
await closeIssue("completed")
