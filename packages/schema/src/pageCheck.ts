import { decodeHtmlEntities } from "./htmlEntities";
import { recordStageSchema, type RecordStage } from "./projectRecord";

/*
 * What an address shows, by rules the site's address check and
 * `buffalo check` share. Pure: each fetches for itself and says what it
 * found in its own words.
 */

/** A first answer slower than this is a problem. */
export const SLOW_ANSWER_MS = 3_000;
/** A certificate with fewer days than this left is a problem. */
export const CERTIFICATE_WARN_DAYS = 14;

/**
 * Hosts whose pages belong to a platform, not the person: a channel, a shop, a
 * profile. Their certificate, sitemap and redirects are the platform's, so a
 * check of one of their pages reports only what the page itself showed.
 */
const PLATFORM_HOSTS = [
  "youtube.com",
  "instagram.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "facebook.com",
  "linkedin.com",
  "threads.net",
  "bsky.app",
  "etsy.com",
  "indiegogo.com",
  "kickstarter.com",
  "eventbrite.com",
  "meetup.com",
  "lu.ma",
  "luma.com",
  "npmjs.com",
  "pypi.org",
  "huggingface.co",
  "substack.com",
  "medium.com",
  "podcasts.apple.com",
  "open.spotify.com",
  "bandcamp.com",
  "itch.io",
  "patreon.com",
  "gumroad.com",
  "linktr.ee",
  "behance.net",
  "dribbble.com",
  "soundcloud.com",
  "twitch.tv",
];

/** True when the address is a page on someone else's platform. */
export function onPlatform(url: { readonly hostname: string }): boolean {
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./u, "");
  return PLATFORM_HOSTS.some(
    (platform) => host === platform || host.endsWith(`.${platform}`),
  );
}

/**
 * What a status says about the page. `wall`: a sign-in or bot wall answered,
 * so the page is there, it just won't be read.
 */
export function pageAnswer(
  status: number | null,
): "answers" | "wall" | "error" | "none" {
  if (status === null) {
    return "none";
  }
  if (status < 400) {
    return "answers";
  }
  return status === 401 || status === 403 || status === 429 ? "wall" : "error";
}

// Hosts that mean "a stranger can pay here". Read from the raw HTML, so a
// checkout drawn by script can be missed; a check says what was found, never
// that nothing exists. Each host must end where the address's host ends, so
// `buy.stripe.com.example.net` is not read as Stripe.
const CHECKOUT_RE =
  /https?:\/\/(?:buy\.stripe\.com|checkout\.stripe\.com|[a-z0-9-]+\.gumroad\.com|gumroad\.com\/l|[a-z0-9-]+\.lemonsqueezy\.com|checkout\.paddle\.com|(?:www\.)?paypal\.com\/(?:cgi-bin|checkoutnow|ncp)|square\.link|checkout\.square\.site|buy\.polar\.sh|polar\.sh\/checkout|[a-z0-9-]+\.myshopify\.com|(?:www\.)?etsy\.com\/(?:shop|listing))(?=[/?#"'\s<>)]|$)[^\s"'<>)]*/gi;
const PRICE_RE = /\$\s?\d{1,5}(?:\.\d{2})?/g;

export interface PageSignals {
  readonly title: string | null;
  readonly description: string | null;
  readonly picture: boolean;
  /** Every payment address linked, whole and once each, in page order. */
  readonly checkoutLinks: readonly string[];
  /** The first price above zero in the visible text. */
  readonly price: string | null;
}

function metaContent(html: string, key: string): string | null {
  for (const pattern of [
    new RegExp(
      `<meta[^>]+(?:name|property)=["']${key}["'][^>]*content=["']([^"']*)["']`,
      "i",
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${key}["']`,
      "i",
    ),
  ]) {
    const value = html.match(pattern)?.[1]?.trim();
    if (value) {
      return value;
    }
  }
  return null;
}

function visibleText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  ).replace(/\s+/g, " ");
}

/** Title, description, preview picture, a price and checkout links, as the HTML has them. */
export function pageSignals(html: string): PageSignals {
  const rawTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = rawTitle
    ? decodeHtmlEntities(rawTitle).replace(/\s+/g, " ").trim().slice(0, 160)
    : "";
  const price =
    [...visibleText(html).matchAll(PRICE_RE)]
      .map((match) => match[0].replace(/\s+/g, ""))
      .find((text) => Number(text.replace(/[^\d.]/g, "")) > 0) ?? null;
  const description =
    metaContent(html, "description") ?? metaContent(html, "og:description");
  return {
    title: title || null,
    description: description
      ? decodeHtmlEntities(description).slice(0, 300)
      : null,
    picture: metaContent(html, "og:image") !== null,
    checkoutLinks: [...new Set(html.match(CHECKOUT_RE) ?? [])],
    price,
  };
}

/**
 * The highest stage with proof, and that proof. A stage is never typed: each
 * past Idea needs its own evidence.
 */
export function highestStage(
  proofs: Readonly<Partial<Record<RecordStage, string | null>>>,
  idea: string,
): { readonly stage: RecordStage; readonly proof: string } {
  for (const stage of [...recordStageSchema.options].reverse()) {
    const proof = proofs[stage];
    if (proof) {
      return { stage, proof };
    }
  }
  return { stage: "idea", proof: idea };
}
