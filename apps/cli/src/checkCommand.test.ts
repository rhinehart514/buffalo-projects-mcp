import { recordStageSchema } from "@buffalo/schema";
import { describe, expect, it, vi } from "vitest";
import {
  analyzeHtml,
  decideStage,
  dedupeCheckouts,
  labeledReadmeUrl,
  type CheckCard,
  findingsFor,
  nextStepFor,
  pricingLinks,
  probeSite,
  type SiteProbe,
} from "./checkCommand";

function site(overrides: Partial<SiteProbe> = {}): SiteProbe {
  return {
    url: "https://example.org",
    finalUrl: "https://example.org/",
    status: 200,
    ms: 120,
    error: null,
    httpsRedirect: true,
    tlsDaysLeft: 60,
    sitemap: true,
    page: {
      title: "Example",
      description: "A thing",
      ogImage: true,
      checkoutLinks: [],
      priceText: null,
    },
    ...overrides,
  };
}

const repo = {
  isRepo: true,
  remote: null,
  commits: 4,
  lastCommitAt: null,
  shipped: [],
};

describe("analyzeHtml", () => {
  it("finds checkout links and visible prices, ignoring script text", () => {
    const signals = analyzeHtml(`
      <title> Kit </title>
      <meta name="description" content="Home kit">
      <meta property="og:image" content="/og.png">
      <script>var p = "$999";</script>
      <p>Home kit $49.95 + $7.95/mo</p>
      <a href="https://buy.stripe.com/abc123">Buy</a>`, "https://kiln.example/");
    expect(signals.title).toBe("Kit");
    expect(signals.description).toBe("Home kit");
    expect(signals.ogImage).toBe(true);
    expect(signals.checkoutLinks).toEqual(["https://buy.stripe.com/abc123"]);
    expect(signals.priceText).toBe("$49.95");
  });
});

describe("real checkout shapes", () => {
  it("counts a server-side checkout form and skips $0 tiers", () => {
    const signals = analyzeHtml(`
      <p>Free $0</p><p>Kit $295</p>
      <form method="post" action="/checkout.php"><button>Buy</button></form>`, "https://kiln.example/");
    expect(signals.checkoutLinks).toEqual(["/checkout.php"]);
    expect(signals.priceText).toBe("$295");
  });

  it("reads a schema.org offer price when the page renders prices in script", () => {
    const signals = analyzeHtml(
      `<script type="application/ld+json">{"name":"Solo","price":"9","priceCurrency":"USD"}</script>`, "https://kiln.example/"
    );
    expect(signals.priceText).toBe("$9 (structured data)");
  });

  it("counts a checkout path on this site only, not a lookalike or an outside page", () => {
    const signals = analyzeHtml(
      `<a href="https://buy.stripe.com.evil.example/a">Pay</a>
       <a href="https://news.example/order-in-the-court">News</a>
       <a href="https://kiln.example/checkout">Buy</a>`,
      "https://kiln.example/",
    );
    expect(signals.checkoutLinks).toEqual(["https://kiln.example/checkout"]);
  });

  it("follows same-site pricing links only", () => {
    const links = pricingLinks(
      `<a href="/pricing.php">Pricing</a><a href="#pricing">jump</a>
       <a href="https://other.com/pricing">x</a><a href="/about">About</a>`,
      "https://rodentradar.com/",
    );
    expect(links).toEqual(["https://rodentradar.com/pricing.php"]);
  });
});

describe("decideStage", () => {
  it("uses the record's one Stage scale and stops at Live, as the address check does", () => {
    const checkout = site({
      page: { ...site().page!, checkoutLinks: ["https://buy.stripe.com/x"] },
    });
    const decided = decideStage({ commits: 0, site: checkout });
    expect(decided.stage).toBe("live");
    expect(decided.evidence).toContain("checkout link");
    expect(recordStageSchema.options).toContain(decided.stage);
  });

  it("falls back to building or idea when the site is down or missing, and marks quiet", () => {
    expect(decideStage({ commits: 2, site: site({ status: 503 }) })).toMatchObject({
      stage: "building",
      quiet: false,
    });
    expect(decideStage({ commits: 0, site: null, isRepo: true })).toMatchObject({
      stage: "building",
      quiet: true,
    });
    expect(decideStage({ commits: 0, site: null })).toMatchObject({
      stage: "idea",
      quiet: true,
    });
  });
});

describe("the site's own check rules", () => {
  it("counts a sign-in or bot wall as a live page, never something to fix", () => {
    const walled = site({ status: 403, page: null });
    expect(decideStage({ commits: 0, site: walled })).toMatchObject({
      stage: "live",
      quiet: false,
    });
    const findings = findingsFor({ repo, site: walled, days: 7 });
    expect(findings.map((finding) => finding.level)).toEqual(["info"]);
  });

  it.each([403, 404, 503])("never reads the page behind a %i as the site's own", async (status) => {
    vi.stubGlobal("fetch", async () => {
      const response = new Response("<html><p>Blocked</p></html>", {
        status,
        headers: { "content-type": "text/html" },
      });
      Object.defineProperty(response, "url", { value: "http://kiln.example/" });
      return response;
    });
    expect((await probeSite("http://kiln.example/")).page).toBeNull();
    vi.unstubAllGlobals();
  });

  it("reads a Shopify or Etsy checkout, and calls an address with no answer Building", () => {
    expect(
      analyzeHtml(`<a href="https://kiln.myshopify.com/cart">Buy</a>`, "https://kiln.example/")
        .checkoutLinks,
    ).toEqual(["https://kiln.myshopify.com/cart"]);
    expect(
      decideStage({ commits: 0, site: site({ status: null, page: null }) })
        .stage,
    ).toBe("building");
  });

  it("leaves a platform's own certificate, sitemap and tags out", () => {
    const channel = site({
      url: "https://www.youtube.com/@kiln",
      finalUrl: "https://www.youtube.com/@kiln",
      tlsDaysLeft: 3,
      sitemap: false,
      page: { ...site().page!, description: null, ogImage: false },
    });
    expect(findingsFor({ repo, site: channel, days: 7 })).toEqual([]);
  });
});

describe("findings and next step", () => {
  it("puts a broken site first and makes fixing it the next step", () => {
    const down = site({
      status: null,
      error: "ENOTFOUND",
      page: null,
      tlsDaysLeft: 5,
    });
    const findings = findingsFor({ repo, site: down, days: 7 });
    expect(findings[0]?.level).toBe("fix");
    const next = nextStepFor({ stage: "building", site: down, findings, repo });
    expect(next).toMatch(
      /^Fix this first: https:\/\/example\.org didn't answer/,
    );
  });

  it("points a live, priced page at a checkout link", () => {
    const priced = site({ page: { ...site().page!, priceText: "$19" } });
    const findings = findingsFor({ repo, site: priced, days: 7 });
    expect(findings.map((f) => f.text)).toContain(
      "price shown ($19) but no checkout link found in the HTML",
    );
    expect(
      nextStepFor({ stage: "live", site: priced, findings, repo }),
    ).toMatch(/add a checkout next to the price/);
  });

  it("flags a quiet repo", () => {
    const findings = findingsFor({
      repo: { ...repo, commits: 0 },
      site: site(),
      days: 14,
    });
    expect(findings.map((f) => f.text)).toContain(
      "no commits in the last 14 days",
    );
  });
});

describe("labeledReadmeUrl", () => {
  it("takes only a URL the author labeled as the project's address", () => {
    expect(
      labeledReadmeUrl(
        "Inspired by https://www.monarch.com and https://figma.com/x",
      ),
    ).toBeNull();
    expect(labeledReadmeUrl("# App\n\nLive: https://myguestmap.com.\n")).toBe(
      "https://myguestmap.com",
    );
    expect(
      labeledReadmeUrl("- **Demo:** [open](https://demo.example.org)"),
    ).toBe("https://demo.example.org");
    expect(labeledReadmeUrl("Production: `https://app.myalphapics.com`")).toBe(
      "https://app.myalphapics.com",
    );
  });
});

describe("dedupeCheckouts", () => {
  const card = (
    name: string,
    remote: string | null,
    commits: number,
  ): CheckCard => ({
    name,
    checkedAt: "",
    days: 7,
    repo: { isRepo: true, remote, commits, lastCommitAt: null, shipped: [] },
    site: null,
    stage: "building",
    stageEvidence: "",
    quiet: false,
    findings: [],
    next: "",
  });

  it("keeps one row per origin, the checkout with the most work", () => {
    const rows = dedupeCheckouts([
      card("a", "git@github.com:me/a.git", 2),
      card("a", "git@github.com:me/a", 9),
      card("b", null, 0),
    ]);
    expect(rows.map((row) => [row.name, row.repo.commits])).toEqual([
      ["a", 9],
      ["b", 0],
    ]);
  });
});
