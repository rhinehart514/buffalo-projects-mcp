// Hosted request failures fall into a few distinct buckets that each need a
// different fix. A bare "failed with 429" sends people chasing rate limits when
// the real cause is usually a Vercel firewall challenge at the edge — that
// returns 429 + `x-vercel-mitigated` *before* the request reaches the app, so
// the API key is irrelevant. Classify the response so the co-pilot can tell the
// builder what is actually wrong and how to fix it.
export type HostedFailureKind =
  | "firewall"
  | "unauthorized"
  | "rate_limited"
  | "server"
  | "unknown";

export class HostedRequestError extends Error {
  readonly kind: HostedFailureKind;
  readonly status: number;
  constructor(kind: HostedFailureKind, status: number, message: string) {
    super(message);
    this.name = "HostedRequestError";
    this.kind = kind;
    this.status = status;
  }
}

// Accepts anything Response-shaped (status + headers.get), so it also works with
// the fetch mocks used in tests.
export function hostedRequestError(
  response: { status: number; headers: { get(name: string): string | null } },
  action: string,
  detail?: string,
): HostedRequestError {
  const status = response.status;
  const suffix = detail ? ` Server said: ${detail}` : "";
  // A Vercel firewall challenge returns 429 WITH this header before the app
  // runs, so this branch must come ahead of the plain 429 branch.
  const mitigated = response.headers.get("x-vercel-mitigated");
  if (mitigated) {
    return new HostedRequestError(
      "firewall",
      status,
      `Blocked by the Vercel firewall before reaching Buffalo (x-vercel-mitigated: ${mitigated}) while trying to ${action}. This is NOT your API key — a bot-protection rule is challenging non-browser clients. Fix it on the Buffalo side: set the project's bot_protection managed rule to "log", or add a System Bypass rule for /api/*.${suffix}`,
    );
  }
  // 403 is the record refusing this act (a person's call, a Never boundary,
  // someone else's work), not a bad key: say what the server said.
  if (status === 403) {
    return new HostedRequestError(
      "unauthorized",
      status,
      `Buffalo refused this (HTTP 403) while trying to ${action}; the key works, but this act isn't allowed for it here.${suffix}`,
    );
  }
  if (status === 401) {
    return new HostedRequestError(
      "unauthorized",
      status,
      `Buffalo rejected the API key (HTTP ${status}) while trying to ${action}. The bp_ token is missing, invalid, or expired — mint a fresh key at /app/settings and set BUFFALO_TOKEN.${suffix}`,
    );
  }
  if (status === 429) {
    return new HostedRequestError(
      "rate_limited",
      status,
      `Buffalo rate-limited the request (HTTP 429) while trying to ${action}. Wait a few seconds and retry.${suffix}`,
    );
  }
  if (status >= 500) {
    return new HostedRequestError(
      "server",
      status,
      `Buffalo had a server error (HTTP ${status}) while trying to ${action}. Retry shortly; if it persists the hosted API may be down.${suffix}`,
    );
  }
  return new HostedRequestError(
    "unknown",
    status,
    `Could not ${action}: hosted request failed with HTTP ${status}.${suffix}`,
  );
}
