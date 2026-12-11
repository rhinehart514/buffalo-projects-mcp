import {
  createAuthenticatedFetch,
  httpTimeoutMs,
} from "@buffalo/project-client";

import { resolveBaseUrl, resolveToken } from "./context.js";

export function hostedReadConfig() {
  const baseUrl = resolveBaseUrl();
  const token = resolveToken();

  if (!token) {
    throw new Error(
      `Buffalo Projects needs a key. Connect to ${baseUrl.replace(/\/+$/g, "")}/api/agent/mcp and sign in, or send an agent key from Settings, under Your agents.`,
    );
  }

  return { baseUrl, token };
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
      options.timeoutMs ??
      httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
  })(path, init);
}
