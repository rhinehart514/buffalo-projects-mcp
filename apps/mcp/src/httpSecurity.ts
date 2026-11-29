import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { bearerToken } from "./security.js";

const DEFAULT_MAX_BODY_BYTES = 1_048_576;
const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1_000;
const DEFAULT_MAX_SESSIONS = 100;
const MAX_CONFIGURED_BODY_BYTES = 16 * 1_048_576;
const MAX_CONFIGURED_SESSION_TTL_MS = 24 * 60 * 60 * 1_000;
const MAX_CONFIGURED_SESSIONS = 1_000;

export interface HttpSecurityConfig {
  host: string;
  allowedOrigins: ReadonlySet<string>;
  allowedHosts: ReadonlySet<string>;
  maxBodyBytes: number;
  maxSessions: number;
  sessionTtlMs: number;
}

export class RequestBodyTooLargeError extends Error {
  constructor() {
    super("MCP request body exceeds the configured limit.");
    this.name = "RequestBodyTooLargeError";
  }
}

function isJsonObject(value: unknown): value is object {
  return value !== null && typeof value === "object";
}

function positiveIntegerFromEnv(
  value: string | undefined,
  fallback: number,
  maximum: number,
): number {
  if (!value || !/^\d+$/.test(value.trim())) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= maximum
    ? parsed
    : fallback;
}

function canonicalOrigin(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "null" || trimmed.includes(",")) {
    return undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function configuredOrigins(value: string | undefined): ReadonlySet<string> {
  if (!value?.trim()) {
    return new Set<string>();
  }
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const origins = entries.map(canonicalOrigin);
  if (origins.some((origin) => origin === undefined)) {
    throw new Error(
      "MCP_ALLOWED_ORIGINS must contain only comma-separated http(s) origins without paths.",
    );
  }
  return new Set(
    origins.filter((origin): origin is string => origin !== undefined),
  );
}

function canonicalHost(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes(",")) {
    return undefined;
  }
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }
    return parsed.host.toLowerCase();
  } catch {
    return undefined;
  }
}

function configuredHosts(value: string | undefined): ReadonlySet<string> {
  if (!value?.trim()) {
    return new Set<string>();
  }
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const hosts = entries.map(canonicalHost);
  if (hosts.some((host) => host === undefined)) {
    throw new Error(
      "MCP_ALLOWED_HOSTS must contain only comma-separated host[:port] values.",
    );
  }
  return new Set(hosts.filter((host): host is string => host !== undefined));
}

function isLoopbackHost(value: string): boolean {
  const host = value
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (host === "localhost" || host === "::1") {
    return true;
  }
  return isIP(host) === 4 && host.startsWith("127.");
}

function isLocalOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      isLoopbackHost(host)
    );
  } catch {
    return false;
  }
}

export function createHttpSecurityConfig(): HttpSecurityConfig {
  const host = process.env["HOST"] ?? "127.0.0.1";
  const allowedOrigins = configuredOrigins(process.env["MCP_ALLOWED_ORIGINS"]);
  const allowedHosts = configuredHosts(process.env["MCP_ALLOWED_HOSTS"]);
  const allowNetwork =
    process.env["MCP_ALLOW_NETWORK"]?.toLowerCase() === "true";
  if (!isLoopbackHost(host)) {
    if (!allowNetwork) {
      throw new Error(
        `Refusing to bind MCP HTTP to non-loopback HOST=${host}. Set MCP_ALLOW_NETWORK=true only when the server is intentionally network-facing.`,
      );
    }
    if (allowedOrigins.size === 0) {
      throw new Error(
        "Refusing network-facing MCP HTTP without MCP_ALLOWED_ORIGINS. Configure exact browser origins separated by commas.",
      );
    }
    if (allowedHosts.size === 0) {
      throw new Error(
        "Refusing network-facing MCP HTTP without MCP_ALLOWED_HOSTS. Configure exact host[:port] values separated by commas.",
      );
    }
  }
  return {
    host,
    allowedOrigins,
    allowedHosts,
    maxBodyBytes: positiveIntegerFromEnv(
      process.env["MCP_MAX_BODY_BYTES"],
      DEFAULT_MAX_BODY_BYTES,
      MAX_CONFIGURED_BODY_BYTES,
    ),
    maxSessions: positiveIntegerFromEnv(
      process.env["MCP_MAX_SESSIONS"],
      DEFAULT_MAX_SESSIONS,
      MAX_CONFIGURED_SESSIONS,
    ),
    sessionTtlMs: positiveIntegerFromEnv(
      process.env["MCP_SESSION_TTL_MS"],
      DEFAULT_SESSION_TTL_MS,
      MAX_CONFIGURED_SESSION_TTL_MS,
    ),
  };
}

export function requestHost(req: IncomingMessage): string | undefined {
  const header = req.headers.host;
  if (Array.isArray(header)) {
    return header.length === 1 && header[0] !== undefined
      ? canonicalHost(header[0])
      : undefined;
  }
  return header === undefined ? undefined : canonicalHost(header);
}

export function hostAllowed(
  req: IncomingMessage,
  config: HttpSecurityConfig,
): boolean {
  const host = requestHost(req);
  if (host === undefined) {
    return false;
  }
  if (config.allowedHosts.size > 0) {
    return config.allowedHosts.has(host);
  }
  const hostname = host.startsWith("[")
    ? host.slice(1, host.indexOf("]"))
    : (host.split(":")[0] ?? "");
  return isLoopbackHost(config.host) && isLoopbackHost(hostname);
}

export function requestCredential(req: IncomingMessage): string | undefined {
  return bearerToken(req.headers["authorization"]);
}

export function credentialsMatch(
  expected: string,
  presented: string | undefined,
): boolean {
  if (!presented) {
    return false;
  }
  const expectedBytes = Buffer.from(expected);
  const presentedBytes = Buffer.from(presented);
  if (expectedBytes.length !== presentedBytes.length) {
    return false;
  }
  return timingSafeEqual(expectedBytes, presentedBytes);
}

function requestOrigin(req: IncomingMessage): {
  invalid: boolean;
  origin: string | undefined;
} {
  const header = req.headers["origin"];
  if (header === undefined) {
    return { invalid: false, origin: undefined };
  }
  if (Array.isArray(header)) {
    if (header.length !== 1 || header[0] === undefined) {
      return { invalid: true, origin: undefined };
    }
    const origin = canonicalOrigin(header[0]);
    return { invalid: origin === undefined, origin };
  }
  const origin = canonicalOrigin(header);
  return { invalid: origin === undefined, origin };
}

export function originAllowed(
  req: IncomingMessage,
  config: HttpSecurityConfig,
): boolean {
  const requested = requestOrigin(req);
  if (requested.invalid) {
    return false;
  }
  if (requested.origin === undefined) {
    return isLoopbackHost(config.host);
  }
  return (
    config.allowedOrigins.has(requested.origin) ||
    (isLoopbackHost(config.host) && isLocalOrigin(requested.origin))
  );
}

export async function readJsonBody(
  req: IncomingMessage,
  maxBodyBytes: number,
): Promise<object | undefined> {
  const contentLength = req.headers["content-length"];
  const declaredLength = Array.isArray(contentLength)
    ? contentLength[0]
    : contentLength;
  if (declaredLength && /^\d+$/.test(declaredLength.trim())) {
    const parsedLength = Number(declaredLength);
    if (Number.isSafeInteger(parsedLength) && parsedLength > maxBodyBytes) {
      req.resume();
      throw new RequestBodyTooLargeError();
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.byteLength;
    if (totalBytes > maxBodyBytes) {
      req.resume();
      throw new RequestBodyTooLargeError();
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!isJsonObject(parsed)) {
    throw new SyntaxError("MCP request body must be a JSON object or batch");
  }
  return parsed;
}
