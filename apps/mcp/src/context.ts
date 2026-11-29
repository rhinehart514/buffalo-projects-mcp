import { AsyncLocalStorage } from "node:async_hooks";

import { buffaloMcpPackage } from "./constants.js";

const defaultHostedBaseUrl = "https://buffaloprojects.com";

export interface HostedRequestContext {
  token?: string | undefined;
  baseUrl?: string | undefined;
}

const hostedRequestContext = new AsyncLocalStorage<HostedRequestContext>();

export function withHostedRequestContext<T>(
  context: HostedRequestContext,
  fn: () => T,
): T {
  return hostedRequestContext.run(context, fn);
}

export function contextToken(): string | undefined {
  return hostedRequestContext.getStore()?.token;
}

export function contextBaseUrl(): string | undefined {
  return hostedRequestContext.getStore()?.baseUrl;
}

export function resolveToken(): string | undefined {
  return contextToken() ?? process.env["BUFFALO_TOKEN"];
}

export function resolveBaseUrl(): string {
  return (
    contextBaseUrl() ??
    process.env["BUFFALO_BASE_URL"] ??
    defaultHostedBaseUrl
  );
}

export function tokenSource():
  | "http-session"
  | "env:BUFFALO_TOKEN"
  | null {
  return contextToken()
    ? "http-session"
    : process.env["BUFFALO_TOKEN"]
      ? "env:BUFFALO_TOKEN"
      : null;
}

export function authInstructions(baseUrl: string) {
  const host = baseUrl.replace(/\/+$/g, "");
  return {
    cliLogin: "buffalo login",
    mcpToken:
      "Create a Buffalo Projects API key, then set BUFFALO_TOKEN=bp_... in the buffalo-projects-mcp server config.",
    settingsUrl: `${host}/app/settings`,
    baseUrlEnv: `BUFFALO_BASE_URL=${host}`,
    codexAndClaudeServerName: buffaloMcpPackage.name,
  };
}
