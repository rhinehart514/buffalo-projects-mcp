import {
  createAuthenticatedFetch,
  hostedRequestError,
  httpTimeoutMs,
} from "@buffalo/project-client";
import { z } from "zod";

import { resolveBaseUrl, resolveToken } from "./context.js";

export function hostedReadConfig() {
  const baseUrl = resolveBaseUrl();
  const token = resolveToken();

  if (!token) {
    throw new Error(
      `Buffalo Projects needs a key. Connect to ${baseUrl.replace(/\/+$/g, "")}/api/agent/mcp and sign in, or make an agent key at ${baseUrl.replace(/\/+$/g, "")}/agents.`,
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

export const jsonSchema = z.json();
export type Json = z.infer<typeof jsonSchema>;

/** One call to the hosted record: JSON in, JSON out, failures named. */
export async function call(
  path: string,
  action: string,
  init: { method?: string; body?: string; timeoutMs?: number } = {},
): Promise<Json> {
  const request: RequestInit = {};
  if (init.method) {
    request.method = init.method;
  }
  if (init.body) {
    request.headers = { "content-type": "application/json" };
    request.body = init.body;
  }
  const response = await hostedFetch(
    path,
    request,
    init.timeoutMs ? { timeoutMs: init.timeoutMs } : {},
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedRequestError(response, action, detail || undefined);
  }
  return jsonSchema.parse(await response.json());
}

/** A project id, described so an agent knows where to get one. */
export const projectIdInputSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/u)
  .describe(
    "The project's id: projects[].project.id from buffalo.project called without one.",
  );
