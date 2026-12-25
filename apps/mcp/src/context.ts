import { AsyncLocalStorage } from "node:async_hooks";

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

/** Where the hosted record lives, with no slash at the end. */
export function resolveBaseUrl(): string {
  return (
    contextBaseUrl() ??
    process.env["BUFFALO_BASE_URL"] ??
    defaultHostedBaseUrl
  ).replace(/\/+$/u, "");
}
