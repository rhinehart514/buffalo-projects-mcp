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
import {
  CERTIFICATE_WARN_DAYS,
  highestStage,
  onPlatform,
  pageAnswer,
  pageSignals,
  recordStageSchema,
  SLOW_ANSWER_MS,
  STAGE_WORD,
  type RecordStage,
} from "@buffalo/schema";
import { discoverProjectRoots, readGit, recencyFor, recentWorkFor } from "./localGit.js";
import type { CliOptions } from "./cliOptions.js";
import { printJson } from "./cliOutput.js";

// What a page shows and which stage that proves are the site's own rules
// (packages/schema, pageCheck.ts). Like the site's address check, a local
// check reaches Live at most: Used and Paid need the owner's record (opens,
// visitors, revenue from a connection). Quiet is not a stage: it marks a
// check that saw no recent movement.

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
  stage: RecordStage;
  stageEvidence: string;
  /** No commits in the window and no answering page: nothing moved. */
  quiet: boolean;
  findings: CheckFinding[];
  next: string;
}

const STAGES = recordStageSchema.options;

const LINK_TARGET_RE = /<(?:form|a)\b[^>]*\b(?:action|href)=["']([^"'#]+)["']/gi;
const OWN_CHECKOUT_PATH_RE = /\/(?:api\/)?(?:checkout|subscribe|cart|buy|order)/i;

/** Checkouts on the site's own server: "/checkout.php", "/api/checkout". */
function ownCheckouts(html: string, base: string): string[] {
  return [...html.matchAll(LINK_TARGET_RE)]
    .map((match) => match[1]!)
    .filter((target) => {
      const url = URL.canParse(target, base) ? new URL(target, base) : null;
      return url?.host === new URL(base).host && OWN_CHECKOUT_PATH_RE.test(url.pathname);
    });
}

// schema.org Offer prices in JSON-LD, e.g. `"price":"9","priceCurrency":"USD"`.
function structuredPrice(html: string): string | null {
  for (const match of html.matchAll(/"price"\s*:\s*"?(\d+(?:\.\d+)?)"?/g)) {
    if (Number(match[1]) > 0) return `$${match[1]} (structured data)`;
  }
  return null;
}

/** The shared page rules, plus a checkout on the site's own server and a price in its structured data. */
export function analyzeHtml(html: string, base: string): PageSignals {
  const page = pageSignals(html);
  return {
    title: page.title,
    description: page.description,
    ogImage: page.picture,
    checkoutLinks: [...new Set([...page.checkoutLinks, ...ownCheckouts(html, base)])].slice(0, 5),
    priceText: page.price ?? structuredPrice(html),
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
  isRepo?: boolean;
}): { stage: RecordStage; evidence: string; quiet: boolean } {
  const { site, commits } = input;
  const page = pageAnswer(site?.status ?? null);
  const quiet = page !== "answers" && page !== "wall" && commits === 0;
  const checkout = site?.page?.checkoutLinks.length ? ", checkout link on the page" : "";
  const { stage, proof } = highestStage(
    {
      live:
        site === null
          ? null
          : page === "answers"
            ? `${displayHost(site)} answers ${site.status}${checkout}`
            : page === "wall"
              ? `${displayHost(site)} answers ${site.status}, behind a sign-in or bot wall`
              : null,
      building:
        commits > 0
          ? `${commits} commits, no live page yet`
          : input.isRepo
            ? "a repo, no recent commits and no live page found"
            : site
              ? "an address that isn't answering"
              : null,
    },
    "no repo and no live page found",
  );
  return { stage, evidence: proof, quiet };
}

function displayHost(site: Pick<SiteProbe, "url" | "finalUrl">): string {
  try {
    return new URL(site.finalUrl ?? site.url).host;
  } catch {
    return site.url;
  }
}

/** A page on YouTube, Etsy, Substack: its certificate, sitemap and tags are the platform's. */
function isPlatformPage(site: Pick<SiteProbe, "url" | "finalUrl">): boolean {
  return onPlatform({ hostname: displayHost(site) });
}

/** What only the site's own owner can change. */
function ownSiteFindings(site: SiteProbe): CheckFinding[] {
  const findings: CheckFinding[] = [];
  if (site.finalUrl?.startsWith("http://")) {
    findings.push({ level: "warn", text: "served over plain http, so browsers mark it not secure" });
  } else if (site.httpsRedirect === false) {
    findings.push({ level: "warn", text: "http:// doesn't redirect to https://" });
  }
  if (site.tlsDaysLeft !== null && site.tlsDaysLeft < CERTIFICATE_WARN_DAYS) {
    findings.push({
      level: site.tlsDaysLeft < 0 ? "fix" : "warn",
      text:
        site.tlsDaysLeft < 0
          ? "TLS certificate has expired"
          : `TLS certificate expires in ${site.tlsDaysLeft} days`,
    });
  }
  if (site.page) {
    if (!site.page.title) findings.push({ level: "warn", text: "page has no <title>" });
    if (!site.page.description) {
      findings.push({ level: "warn", text: "no meta description (search and link previews show nothing)" });
    }
    if (!site.page.ogImage) findings.push({ level: "info", text: "no og:image, so shared links have no picture" });
  }
  if (site.sitemap === false) findings.push({ level: "info", text: "no /sitemap.xml" });
  return findings;
}

export function findingsFor(card: Pick<CheckCard, "repo" | "site" | "days">): CheckFinding[] {
  const findings: CheckFinding[] = [];
  const { site, repo } = card;
  if (site) {
    const answer = pageAnswer(site.status);
    if (site.error || answer === "none") {
      findings.push({ level: "fix", text: `${site.url} didn't answer (${site.error ?? "no response"})` });
    } else if (answer === "error") {
      findings.push({ level: "fix", text: `${site.url} returns ${site.status}` });
    } else if (answer === "wall") {
      findings.push({
        level: "info",
        text: `${site.url} answers ${site.status}: a sign-in or bot wall, so the page is there but couldn't be read`,
      });
    }
    if (site.ms !== null && site.ms > SLOW_ANSWER_MS) {
      findings.push({ level: "warn", text: `first response took ${(site.ms / 1000).toFixed(1)}s` });
    }
    if (!isPlatformPage(site)) findings.push(...ownSiteFindings(site));
    if (site.page?.priceText && site.page.checkoutLinks.length === 0) {
      findings.push({
        level: "info",
        text: `price shown (${site.page.priceText}) but no checkout link found in the HTML`,
      });
    }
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

export function nextStepFor(card: Pick<CheckCard, "stage" | "site" | "findings" | "repo"> & { quiet?: boolean }): string {
  const broken = card.findings.find((finding) => finding.level === "fix");
  if (broken) return `Fix this first: ${broken.text}.`;
  if (card.quiet) {
    return "Quiet. Ship one thing this week, or park it so it stops counting. If it's live, pass --url.";
  }
  switch (card.stage) {
    case "idea":
    case "building":
      return "Put it at a public URL this week. Live beats finished.";
    case "live":
      if (card.site?.page?.checkoutLinks.length) {
        return "A stranger can reach a checkout. Paid counts revenue a connected source reports: buffalo login, then connect Stripe on your project.";
      }
      return card.site?.page?.priceText
        ? "You show a price but no checkout this check can see. If people can already pay, connect Stripe on your record; if not, add a checkout next to the price."
        : "Get one person who isn't you to use it this week. Used is the next stage, and your record counts opens and visitors.";
    case "used":
    case "paid":
      return "Keep it moving; your record tracks the rest.";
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
    if (type.includes("html") && pageAnswer(response.status) === "answers") {
      const html = (await response.text()).slice(0, 2_000_000);
      const home = analyzeHtml(html, response.url);
      const extra =
        home.checkoutLinks.length > 0
          ? []
          : await Promise.all(
              pricingLinks(html, response.url).map((link) =>
                timedFetch(link)
                  .then(async (r) => (r.ok ? analyzeHtml((await r.text()).slice(0, 2_000_000), r.url) : null))
                  .catch(() => null),
              ),
            );
      probe.page = mergeSignals(home, extra.filter((page): page is PageSignals => page !== null));
    }
  } catch (error) {
    probe.error = error instanceof Error ? (error.cause as Error | undefined)?.message ?? error.message : "fetch failed";
    return probe;
  }
  if (isPlatformPage(probe)) return probe;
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
  const { stage, evidence, quiet } = decideStage({ commits: repo.commits, site, isRepo: repo.isRepo });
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
    quiet,
    findings,
    next: nextStepFor({ stage, site, findings, repo, quiet }),
  };
}

function ladder(card: Pick<CheckCard, "stage" | "quiet">): string {
  const at = STAGES.indexOf(card.stage);
  const steps = STAGES.map((s, i) => (i === at ? `[${STAGE_WORD[s]}]` : STAGE_WORD[s])).join(" → ");
  return card.quiet ? `${steps} · quiet` : steps;
}

const MARK = { fix: "✗", warn: "!", info: "·" } as const;

export function renderText(card: CheckCard): string {
  const lines = [``, `  ${card.name}`, `  ${ladder(card)}`, `  stage evidence: ${card.stageEvidence}`, ``];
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
  const lines = [`### ${card.name}`, ``, `**${STAGE_WORD[card.stage]}${card.quiet ? ", quiet" : ""}** (${card.stageEvidence})`, ``];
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
      `  ${cell(card.name, 24)} ${cell(STAGE_WORD[card.stage], 11)} ${cell(String(card.repo.commits), 8)} ${cell(site, 26)} ${cell(card.next, 70)}`,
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
