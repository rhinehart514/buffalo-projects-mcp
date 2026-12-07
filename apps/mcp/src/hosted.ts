import {
  HostedRequestError,
  createAuthenticatedFetch,
  httpTimeoutMs,
} from "@buffalo/project-client";
import { z } from "zod";

import {
  authInstructions,
  resolveBaseUrl,
  resolveToken,
  tokenSource,
} from "./context.js";
import { accountCapabilityBoundary } from "./constants.js";
import { createHttpProjectReadRepository } from "@buffalo/project-client";
import { authStatusInputSchema } from "./schemas.js";

export function hostedReadConfig() {
  const baseUrl = resolveBaseUrl();
  const token = resolveToken();

  if (!token) {
    throw new Error(
      [
        "Buffalo hosted tools need a connected builder account.",
        "Run buffalo.auth_status for setup instructions, or set BUFFALO_TOKEN=bp_... in this MCP server's environment.",
        `Create an API key from ${baseUrl.replace(/\/+$/g, "")}/app/settings.`,
        "Local read-only tools such as buffalo.find_projects and buffalo.build_resume_brief work without login.",
        accountCapabilityBoundary.currentState,
      ].join(" "),
    );
  }

  return { baseUrl, token };
}

export async function authStatus(input: z.infer<typeof authStatusInputSchema>) {
  const baseUrl = resolveBaseUrl();
  const token = resolveToken();
  const tokenSourceValue = tokenSource();
  const host = baseUrl.replace(/\/+$/g, "");
  const instructions = authInstructions(host);
  const capabilityBoundary = accountCapabilityBoundary;

  if (!token) {
    return {
      ok: false,
      authenticated: false,
      baseUrl: host,
      tokenSource: tokenSourceValue,
      localTools: "ready",
      hostedTools: "needs-token",
      verification: {
        checked: false,
        reason:
          "No configured BUFFALO_TOKEN or HTTP session token was provided.",
      },
      instructions,
      capabilityBoundary,
    };
  }

  if (input.verify === false) {
    return {
      ok: true,
      authenticated: true,
      baseUrl: host,
      tokenSource: tokenSourceValue,
      localTools: "ready",
      hostedTools: "configured",
      verification: {
        checked: false,
        reason: "Verification was skipped by request.",
      },
      instructions,
      capabilityBoundary,
    };
  }

  try {
    const projects = await createHttpProjectReadRepository({
      baseUrl: host,
      token,
      timeoutMs: httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
    }).list();
    return {
      ok: true,
      authenticated: true,
      baseUrl: host,
      tokenSource: tokenSourceValue,
      localTools: "ready",
      hostedTools: "verified",
      verification: {
        checked: true,
        ok: true,
        visibleProjectCount: projects.length,
      },
      instructions,
      capabilityBoundary,
    };
  } catch (error) {
    const kind = error instanceof HostedRequestError ? error.kind : "unknown";
    const hostedTools =
      kind === "firewall"
        ? "blocked-by-firewall"
        : kind === "unauthorized"
          ? "token-invalid"
          : kind === "rate_limited"
            ? "rate-limited"
            : "token-present-but-not-verified";
    return {
      // Only an explicit 401/403 proves the token itself is bad. A firewall
      // block or transient rate-limit means the request never reached the app —
      // the token may be perfectly valid — so don't report it as an auth error.
      ok: false,
      authenticated: false,
      baseUrl: host,
      tokenSource: tokenSourceValue,
      localTools: "ready",
      hostedTools,
      verification: {
        checked: true,
        ok: false,
        kind,
        error: error instanceof Error ? error.message : "Unknown auth error.",
      },
      instructions,
      capabilityBoundary,
    };
  }
}

export function hostedProjectRepository() {
  const config = hostedReadConfig();
  return createHttpProjectReadRepository({
    ...config,
    timeoutMs: httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
  });
}

export async function hostedFetch(
  path: string,
  init: RequestInit = {},
  /** For a call that waits on purpose, such as a long read of signals. */
  options: { timeoutMs?: number } = {},
): Promise<Response> {
  return createAuthenticatedFetch({
    ...hostedReadConfig(),
    timeoutMs:
      options.timeoutMs ?? httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
  })(path, init);
}

export function maybeHostedReadConfig() {
  try {
    return hostedReadConfig();
  } catch {
    return null;
  }
}
