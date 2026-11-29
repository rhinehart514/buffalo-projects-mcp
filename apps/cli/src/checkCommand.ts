// `buffalo check`: one run, no account, a useful read on a project.
//
// Reads the repo you're standing in (git only) and the public URL it ships to
// (one HTTP fetch, one TLS handshake), then prints a project card: what shipped,
// whether the site is healthy, the stage the evidence supports, what's wrong,
// and one next step. Deterministic, no LLM, no network calls to Buffalo
// Projects. `--json` is the same card for agents; `--markdown` is the card to
// paste into a ship log or show on a Tuesday screen.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, basename } from "node:path";
import { connect } from "node:tls";
import { discoverProjectRoots, readGit, recencyFor, recentWorkFor } from "@buffalo/scanner";
import type { CliOptions } from "./cliOptions.js";
import { printJson } from "./cliOutput.js";

// "quiet" sits off the ladder: no recent commits and no live page means the
// check has no evidence of a stage, not that the project is an idea.
export type CheckStage = "quiet" | "building" | "live" | "price-live";

export interface PageSignals {
  title: string | null;
  description: string | null;
  ogImage: boolean;
  checkoutLinks: string[];
  priceText: string | null;
}

export interface SiteProbe {
  url: string;
  finalUrl: string | null;
  status: number | null;
  ms: number | null;
  error: string | null;
  httpsRedirect: boolean | null;
  tlsDaysLeft: number | null;
  sitemap: boolean | null;
  page: PageSignals | null;
}

export interface CheckFinding {
  level: "fix" | "warn" | "info";
  text: string;
}

export interface CheckCard {
  name: string;
  checkedAt: string;
  days: number;
  repo: {
    isRepo: boolean;
    remote: string | null;
    commits: number;
    lastCommitAt: string | null;
    shipped: string[];
  };
  site: SiteProbe | null;
  stage: CheckStage;
  stageEvidence: string;
  findings: CheckFinding[];
  next: string;
}

const STAGES: readonly CheckStage[] = ["building", "live", "price-live"];
const STAGE_LABEL: Record<CheckStage, string> = {
  quiet: "Quiet",
  building: "Building",
  live: "Live",
  "price-live": "Price live",
};

// Payment hosts that mean "a stranger can pay here". Matching runs on the raw
// HTML, so script-rendered checkouts can be missed; the card says so.
const CHECKOUT_RE =
  /https?:\/\/(?:buy\.stripe\.com|checkout\.stripe\.com|[a-z0-9-]+\.gumroad\.com|gumroad\.com\/l|[a-z0-9-]+\.lemonsqueezy\.com|checkout\.paddle\.com|(?:www\.)?paypal\.com\/(?:cgi-bin|checkoutnow|ncp)|square\.link|checkout\.square\.site|buy\.polar\.sh|polar\.sh\/checkout)[^\s"'<>)]*/gi;
const PRICE_RE =
  /\$\s?\d{1,5}(?:\.\d{2})?\s*(?:\/\s?(?:mo|month|yr|year|user|seat)|per\s(?:month|year|user))?/i;

function metaContent(html: string, key: string): string | null {
  const patterns = [
    new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]*content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${key}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
}

function visibleText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");
}

// Checkouts that run through the site's own server: a form or link whose
// target is a checkout/subscribe/cart path ("/checkout.php", "/api/checkout").
const CHECKOUT_ACTION_RE =
  /<(?:form|a)\b[^>]*\b(?:action|href)=["']([^"'#]*\/(?:api\/)?(?:checkout|subscribe|cart|buy|order)[^"'#]*)["']/gi;

function firstPaidPrice(text: string): string | null {
  for (const match of text.matchAll(new RegExp(PRICE_RE.source, "gi"))) {
    const amount = Number(match[0].replace(/[^\d.]/g, "").replace(/\.$/, ""));
    if (amount > 0) return match[0].trim();
  }
  return null;
}

// schema.org Offer prices in JSON-LD, e.g. `"price":"9","priceCurrency":"USD"`.
function structuredPrice(html: string): string | null {
  for (const match of html.matchAll(/"price"\s*:\s*"?(\d+(?:\.\d+)?)"?/g)) {
    if (Number(match[1]) > 0) return `$${match[1]} (structured data)`;
  }
  return null;
}

export function analyzeHtml(html: string): PageSignals {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || null;
  const actions = [...html.matchAll(CHECKOUT_ACTION_RE)].map((match) => match[1]!);
  const checkoutLinks = [...new Set([...(html.match(CHECKOUT_RE) ?? []), ...actions])].slice(0, 5);
  return {
    title,
    description: metaContent(html, "description") ?? metaContent(html, "og:description"),
    ogImage: metaContent(html, "og:image") !== null,
    checkoutLinks,
    priceText: firstPaidPrice(visibleText(html)) ?? structuredPrice(html),
  };
}

// Same-site pages worth one extra fetch when the home page shows no checkout.
export function pricingLinks(html: string, base: string): string[] {
  const origin = new URL(base);
  const found = new Set<string>();
  for (const match of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    const href = match[1]!;
    if (!/(pric|plans?\b|buy|shop|store|order|subscribe|kit)/i.test(href)) continue;
    try {
      const url = new URL(href, origin);
      if (url.host === origin.host && url.href !== origin.href) found.add(url.href);
    } catch {
      // Ignore malformed hrefs.
    }
  }
  return [...found].slice(0, 2);
}

function mergeSignals(home: PageSignals, extra: PageSignals[]): PageSignals {
  return {
    ...home,
    checkoutLinks: [...new Set([...home.checkoutLinks, ...extra.flatMap((page) => page.checkoutLinks)])].slice(0, 5),
    priceText: home.priceText ?? extra.find((page) => page.priceText)?.priceText ?? null,
  };
}

export function decideStage(input: {
  commits: number;
  site: SiteProbe | null;
}): { stage: CheckStage; evidence: string } {
  const { site } = input;
  const up = site !== null && site.status !== null && site.status < 400;
  if (up && site.page && site.page.checkoutLinks.length > 0) {
    return { stage: "price-live", evidence: `checkout link on ${displayHost(site)}` };
  }
  if (up) {
    return { stage: "live", evidence: `${displayHost(site)} answers ${site.status}` };
  }
  if (input.commits > 0) {
    return { stage: "building", evidence: `${input.commits} commits, no live page yet` };
  }
  return { stage: "quiet", evidence: "no recent commits and no live page found" };
}

function displayHost(site: SiteProbe): string {
  try {
    return new URL(site.finalUrl ?? site.url).host;
  } catch {
    return site.url;
  }
}

export function findingsFor(card: Pick<CheckCard, "repo" | "site" | "days">): CheckFinding[] {
  const findings: CheckFinding[] = [];
  const { site, repo } = card;
  if (site) {
    if (site.error || site.status === null) {
      findings.push({ level: "fix", text: `${site.url} didn't answer (${site.error ?? "no response"})` });
    } else if (site.status >= 400) {
      findings.push({ level: "fix", text: `${site.url} returns ${site.status}` });
    }
    if (site.tlsDaysLeft !== null && site.tlsDaysLeft < 14) {
      findings.push({
        level: site.tlsDaysLeft < 0 ? "fix" : "warn",
        text: site.tlsDaysLeft < 0
          ? "TLS certificate has expired"
          : `TLS certificate expires in ${site.tlsDaysLeft} days`,
      });
    }
    if (site.httpsRedirect === false) {
      findings.push({ level: "warn", text: "http:// doesn't redirect to https://" });
    }
    if (site.ms !== null && site.ms > 3000) {
      findings.push({ level: "warn", text: `first response took ${(site.ms / 1000).toFixed(1)}s` });
    }
    if (site.page) {
      if (!site.page.title) findings.push({ level: "warn", text: "page has no <title>" });
      if (!site.page.description) {
        findings.push({ level: "warn", text: "no meta description (search and link previews show nothing)" });
      }
      if (!site.page.ogImage) findings.push({ level: "info", text: "no og:image, so shared links have no picture" });
      if (site.page.priceText && site.page.checkoutLinks.length === 0) {
        findings.push({
          level: "info",
          text: `price shown (${site.page.priceText}) but no checkout link found in the HTML`,
        });
      }
    }
    if (site.sitemap === false) findings.push({ level: "info", text: "no /sitemap.xml" });
  } else {
    findings.push({ level: "info", text: "no public URL found (pass --url, or set homepage in package.json)" });
  }
  if (repo.isRepo && repo.commits === 0) {
    findings.push({ level: "warn", text: `no commits in the last ${card.days} days` });
  }
  if (!repo.isRepo) findings.push({ level: "info", text: "not a git repository, so there's no shipping history" });
  const order = { fix: 0, warn: 1, info: 2 };
  return findings.sort((a, b) => order[a.level] - order[b.level]);
}

export function nextStepFor(card: Pick<CheckCard, "stage" | "site" | "findings" | "repo">): string {
  const broken = card.findings.find((finding) => finding.level === "fix");
  if (broken) return `Fix this first: ${broken.text}.`;
  switch (card.stage) {
    case "quiet":
      return "Quiet. Ship one thing this week, or park it so it stops counting. If it's live, pass --url.";
    case "building":
      return "Put it at a public URL this week. Live beats finished.";
    case "live":
      return card.site?.page?.priceText
        ? "You show a price but no checkout this check can see. If people can already pay, say so on your record; if not, add a checkout next to the price."
        : "Put a price in front of a stranger. That's the Price live stage.";
    case "price-live":
      return "Ask one named person to pay this week. Revenue is the next stage, and only a payment proves it.";
  }
}

async function probeTls(host: string): Promise<number | null> {
  return new Promise((resolve) => {
    const socket = connect({ host, port: 443, servername: host, timeout: 8000 }, () => {
      const validTo = socket.getPeerCertificate()?.valid_to;
      socket.end();
      if (!validTo) return resolve(null);
      resolve(Math.floor((Date.parse(validTo) - Date.now()) / 86_400_000));
    });
    socket.on("error", () => resolve(null));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(null);
    });
  });
}

async function timedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(10_000),
    headers: { "user-agent": "buffalo-check/0.1 (+https://buffaloprojects.com)" },
  });
}

export async function probeSite(url: string): Promise<SiteProbe> {
  const probe: SiteProbe = {
    url,
    finalUrl: null,
    status: null,
    ms: null,
    error: null,
    httpsRedirect: null,
    tlsDaysLeft: null,
    sitemap: null,
    page: null,
  };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    probe.error = "not a valid URL";
    return probe;
  }
  const started = Date.now();
  try {
    const response = await timedFetch(parsed.href);
    probe.ms = Date.now() - started;
    probe.status = response.status;
    probe.finalUrl = response.url;
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("html")) {
      const html = (await response.text()).slice(0, 2_000_000);
      const home = analyzeHtml(html);
      const extra =
        home.checkoutLinks.length > 0
          ? []
          : await Promise.all(
              pricingLinks(html, response.url).map((link) =>
                timedFetch(link)
                  .then(async (r) => (r.ok ? analyzeHtml((await r.text()).slice(0, 2_000_000)) : null))
                  .catch(() => null),
              ),
            );
      probe.page = mergeSignals(home, extra.filter((page): page is PageSignals => page !== null));
    }
  } catch (error) {
    probe.error = error instanceof Error ? (error.cause as Error | undefined)?.message ?? error.message : "fetch failed";
    return probe;
  }
  const finalHost = new URL(probe.finalUrl ?? parsed.href);
  const [tls, http, sitemap] = await Promise.all([
    finalHost.protocol === "https:" ? probeTls(finalHost.hostname) : Promise.resolve(null),
    timedFetch(`http://${parsed.host}${parsed.pathname}`, { redirect: "manual" })
      .then((r) => (r.headers.get("location") ?? "").startsWith("https://"))
      .catch(() => null),
    timedFetch(new URL("/sitemap.xml", finalHost).href)
      .then((r) => r.ok)
      .catch(() => null),
  ]);
  probe.tlsDaysLeft = tls;
  probe.httpsRedirect = http;
  probe.sitemap = sitemap;
  return probe;
}

// A README is full of links (docs, competitors, design files). Only trust one
// the author labeled as the project's own address, e.g. "Live: https://…".
const LABELED_URL_RE =
  /(?:^|\n)\s*(?:[-*]\s*)?(?:\*\*)?(?:live|demo|site|website|homepage|production|url|app)(?:\s+(?:site|url|at))?(?:\*\*)?\s*[:：]\s*(?:\*\*)?\[?[^\n(]*?\(?\s*(https?:\/\/[^\s)"'<>\]`]+)/i;

export function labeledReadmeUrl(text: string): string | null {
  return text.match(LABELED_URL_RE)?.[1]?.replace(/[.,;]+$/, "") ?? null;
}

export async function discoverUrl(root: string): Promise<string | null> {
  try {
    // SAFETY: only `homepage` is read, and it goes through cleanUrl-style
    // validation below; any other shape yields no URL.
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { homepage?: string };
    if (pkg.homepage?.startsWith("http") && !/github\.com/.test(pkg.homepage)) return pkg.homepage;
  } catch {
    // No package.json is fine.
  }
  if (existsSync(join(root, "CNAME"))) {
    const host = (await readFile(join(root, "CNAME"), "utf8")).trim();
    if (host) return `https://${host}`;
  }
  for (const name of ["README.md", "readme.md", "README"]) {
    if (!existsSync(join(root, name))) continue;
    const url = labeledReadmeUrl((await readFile(join(root, name), "utf8")).slice(0, 20_000));
    if (url) return url;
  }
  return null;
}

function remoteName(remote: string | undefined, root: string): string {
  const fromRemote = remote?.match(/([^/:]+?)(?:\.git)?$/)?.[1];
  return fromRemote ?? basename(root);
}

export async function buildCheckCard(root: string, options: { url?: string; days: number }): Promise<CheckCard> {
  const [git, url] = await Promise.all([
    readGit(root, options.days),
    options.url ? Promise.resolve(options.url) : discoverUrl(root),
  ]);
  const recency = recencyFor(git, ".");
  const repo = {
    isRepo: git.isRepo,
    remote: git.remoteUrl ?? null,
    commits: recency.commitCount,
    lastCommitAt: recency.lastCommitAt,
    shipped: recentWorkFor(git, ".", 6),
  };
  const site = url ? await probeSite(url.startsWith("http") ? url : `https://${url}`) : null;
  const { stage, evidence } = decideStage({ commits: repo.commits, site });
  const base = { repo, site, days: options.days };
  const findings = findingsFor(base);
  return {
    name: remoteName(git.remoteUrl, root),
    checkedAt: new Date().toISOString(),
    days: options.days,
    repo,
    site,
    stage,
    stageEvidence: evidence,
    findings,
    next: nextStepFor({ stage, site, findings, repo }),
  };
}

function ladder(stage: CheckStage): string {
  if (stage === "quiet") return "Quiet (off the ladder): Building → Live → Price live → Revenue";
  const at = STAGES.indexOf(stage);
  return [...STAGES.map((s, i) => (i === at ? `[${STAGE_LABEL[s]}]` : STAGE_LABEL[s])), "Revenue"].join(" → ");
}

const MARK = { fix: "✗", warn: "!", info: "·" } as const;

export function renderText(card: CheckCard): string {
  const lines = [``, `  ${card.name}`, `  ${ladder(card.stage)}`, `  stage evidence: ${card.stageEvidence}`, ``];
  if (card.repo.isRepo) {
    lines.push(`  Shipped, last ${card.days} days (${card.repo.commits} commits)`);
    for (const item of card.repo.shipped) lines.push(`    - ${item}`);
    if (card.repo.shipped.length === 0) lines.push("    (nothing beyond housekeeping)");
    lines.push("");
  }
  if (card.site) {
    const s = card.site;
    const tls = s.tlsDaysLeft === null ? "" : ` · TLS ${s.tlsDaysLeft}d`;
    const speed = s.ms === null ? "" : ` · ${s.ms}ms`;
    lines.push(`  Site  ${s.finalUrl ?? s.url}  ${s.status ?? "down"}${speed}${tls}`);
    if (s.page?.checkoutLinks.length) lines.push(`        checkout: ${s.page.checkoutLinks[0]}`);
    lines.push("");
  }
  if (card.findings.length) {
    lines.push("  Findings");
    for (const finding of card.findings) lines.push(`    ${MARK[finding.level]} ${finding.text}`);
    lines.push("");
  }
  lines.push(`  → ${card.next}`, "");
  lines.push("  Keep this current and on your profile: buffalo login, then buffalo hooks install");
  lines.push("  Checkout detection reads the page's HTML, so links rendered only by scripts can be missed.", "");
  return lines.join("\n");
}

export function renderMarkdown(card: CheckCard): string {
  const lines = [`### ${card.name}`, ``, `**${STAGE_LABEL[card.stage]}** (${card.stageEvidence})`, ``];
  if (card.repo.shipped.length) {
    lines.push(`Shipped in the last ${card.days} days:`);
    for (const item of card.repo.shipped) lines.push(`- ${item}`);
    lines.push("");
  }
  if (card.site?.finalUrl) lines.push(`Live at ${card.site.finalUrl}`, "");
  lines.push(`Next: ${card.next}`);
  return lines.join("\n");
}

function cell(value: string, width: number): string {
  return value.length > width ? `${value.slice(0, width - 1)}…` : value.padEnd(width);
}

/** One row per project, broken first, then the busiest. */
export function renderPortfolio(cards: CheckCard[]): string {
  const rank = (card: CheckCard) => (card.findings.some((f) => f.level === "fix") ? 0 : 1);
  const sorted = [...cards].sort((a, b) => rank(a) - rank(b) || b.repo.commits - a.repo.commits);
  const lines = [
    "",
    `  ${cell("Project", 24)} ${cell("Stage", 11)} ${cell("Commits", 8)} ${cell("Site", 26)} Next`,
  ];
  for (const card of sorted) {
    const site = card.site
      ? `${card.site.status ?? "down"} ${card.site.finalUrl ? new URL(card.site.finalUrl).host : card.site.url}`
      : "-";
    lines.push(
      `  ${cell(card.name, 24)} ${cell(STAGE_LABEL[card.stage], 11)} ${cell(String(card.repo.commits), 8)} ${cell(site, 26)} ${cell(card.next, 70)}`,
    );
  }
  const quiet = cards.filter((card) => card.repo.isRepo && card.repo.commits === 0).length;
  const broken = cards.filter((card) => rank(card) === 0).length;
  lines.push("", `  ${cards.length} projects · ${broken} need a fix · ${quiet} quiet for ${cards[0]?.days ?? 7}+ days`, "");
  return lines.join("\n");
}

/**
 * Worktrees and copies of one repo share an origin and a history. Keep one row
 * per origin: the checkout with the most recent work.
 */
export function dedupeCheckouts(cards: CheckCard[]): CheckCard[] {
  const byRemote = new Map<string, CheckCard>();
  const loose: CheckCard[] = [];
  for (const card of cards) {
    const key = card.repo.remote?.replace(/\.git$/, "").toLowerCase();
    if (!key) {
      loose.push(card);
      continue;
    }
    const seen = byRemote.get(key);
    if (!seen || card.repo.commits > seen.repo.commits || (!seen.site && card.site)) {
      byRemote.set(key, card);
    }
  }
  return [...byRemote.values(), ...loose];
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index]!);
      }
    }),
  );
  return results;
}

export async function checkCommand(
  pathArg: string | undefined,
  options: Pick<CliOptions, "json" | "markdown" | "days" | "url" | "all">,
): Promise<number> {
  const root = pathArg ?? process.cwd();
  if (options.all) {
    const roots = discoverProjectRoots(root);
    const cards = dedupeCheckouts(
      await mapLimit(roots, 4, (dir) => buildCheckCard(dir, { days: options.days ?? 7 })),
    );
    if (options.json) printJson({ ok: true, cards });
    else console.log(renderPortfolio(cards));
    return cards.some((card) => card.findings.some((f) => f.level === "fix")) ? 2 : 0;
  }
  const card = await buildCheckCard(root, { url: options.url, days: options.days ?? 7 });
  if (options.json) printJson({ ok: true, card });
  else console.log(options.markdown ? renderMarkdown(card) : renderText(card));
  return card.findings.some((finding) => finding.level === "fix") ? 2 : 0;
}
