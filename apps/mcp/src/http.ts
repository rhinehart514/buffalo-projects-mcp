import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { HostedRequestError } from "@buffalo/project-client";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { buffaloMcpPackage } from "./constants.js";
import { createBuffaloMcpServer } from "./server.js";
import { withHostedRequestContext } from "./context.js";
import { resolveBaseUrl } from "./context.js";
import {
  createHttpProjectReadRepository,
  httpTimeoutMs,
} from "@buffalo/project-client";
import {
  credentialsMatch,
  createHttpSecurityConfig,
  hostAllowed,
  originAllowed,
  readJsonBody,
  requestHost,
  requestCredential,
  type HttpSecurityConfig,
  RequestBodyTooLargeError,
} from "./httpSecurity.js";

const SESSION_HEADER = "mcp-session-id";
const MCP_PATH = "/mcp";
const HEALTH_PATH = "/health";

/**
 * One MCP server + transport per live session. The Streamable-HTTP transport is
 * stateful: the client gets an `mcp-session-id` on initialize and replays it on
 * every subsequent POST/GET/DELETE. Each session carries its own builder token
 * (resolved from the Authorization header at initialize time), so a single HTTP
 * process can serve more than one builder without crossing credentials.
 */
interface Session {
  transport: StreamableHTTPServerTransport;
  /**
   * The builder credentials this session authenticated with. Re-applied to the
   * async context on every request for the session so tool handlers resolve the
   * right builder even though the SDK owns the request lifecycle.
   */
  token: string;
  baseUrl: string | undefined;
  lastAccessAt: number;
}

type CredentialValidationResult = "invalid" | "unavailable" | "valid";

type CredentialValidator = (
  token: string,
  baseUrl: string,
) => Promise<CredentialValidationResult>;

interface BuffaloHttpRequestListener {
  (req: IncomingMessage, res: ServerResponse): void;
  close(): Promise<void>;
}

function isAddressInfo(
  address: AddressInfo | string | null,
): address is AddressInfo {
  return address !== null && typeof address === "object";
}

function baseUrlOverride(): string | undefined {
  return process.env["BUFFALO_BASE_URL"];
}

async function validateBuilderCredential(
  token: string,
  baseUrl: string,
): Promise<CredentialValidationResult> {
  try {
    await withHostedRequestContext({ token, baseUrl }, () =>
      createHttpProjectReadRepository({
        baseUrl,
        token,
        timeoutMs: httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
      }).list(),
    );
    return "valid";
  } catch (error) {
    return error instanceof HostedRequestError && error.kind === "unauthorized"
      ? "invalid"
      : "unavailable";
  }
}

function sessionIdFromRequest(req: IncomingMessage): string | undefined {
  const header = req.headers[SESSION_HEADER];
  return Array.isArray(header) ? header[0] : header;
}

function closeSessionTransport(transport: StreamableHTTPServerTransport): void {
  void transport.close().catch(() => undefined);
}

function pruneExpiredSessions(
  sessions: Map<string, Session>,
  sessionTtlMs: number,
): void {
  const now = Date.now();
  for (const [sessionId, session] of sessions) {
    if (now - session.lastAccessAt >= sessionTtlMs) {
      sessions.delete(sessionId);
      closeSessionTransport(session.transport);
    }
  }
}

function oldestSessionId(
  sessions: Map<string, Session>,
  token: string,
): string | undefined {
  let oldestId: string | undefined;
  let oldestAccess = Number.POSITIVE_INFINITY;
  for (const [sessionId, session] of sessions) {
    if (
      credentialsMatch(session.token, token) &&
      session.lastAccessAt < oldestAccess
    ) {
      oldestId = sessionId;
      oldestAccess = session.lastAccessAt;
    }
  }
  return oldestId;
}

function registerSession(
  sessions: Map<string, Session>,
  sessionId: string,
  session: Session,
  config: HttpSecurityConfig,
): void {
  pruneExpiredSessions(sessions, config.sessionTtlMs);
  const credentialSessions = () =>
    [...sessions.values()].filter((current) =>
      credentialsMatch(current.token, session.token),
    ).length;
  while (credentialSessions() >= config.maxSessions) {
    const oldestId = oldestSessionId(sessions, session.token);
    if (!oldestId) {
      break;
    }
    const oldest = sessions.get(oldestId);
    sessions.delete(oldestId);
    if (oldest) {
      closeSessionTransport(oldest.transport);
    }
  }
  sessions.set(sessionId, session);
}

function unauthorized(res: ServerResponse): void {
  jsonRpcError(
    res,
    401,
    -32001,
    "MCP builder credentials are missing or invalid.",
  );
}

function forbiddenOrigin(res: ServerResponse): void {
  jsonRpcError(res, 403, -32003, "MCP request origin is not allowed.");
}

function writeJson<T>(res: ServerResponse, status: number, body: T): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function jsonRpcError(
  res: ServerResponse,
  status: number,
  code: number,
  message: string,
): void {
  writeJson(res, status, {
    jsonrpc: "2.0",
    error: { code, message },
    id: null,
  });
}

/**
 * Stand up a fresh MCP server + transport for a new session and register it by
 * the session id the SDK assigns at initialize. The session is torn down when
 * the transport closes (client DELETE, disconnect, or server shutdown).
 */
async function openSession(
  sessions: Map<string, Session>,
  token: string,
  baseUrl: string | undefined,
  requestHostValue: string,
  config: HttpSecurityConfig,
): Promise<Session> {
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    allowedHosts: [requestHostValue],
    enableDnsRebindingProtection: true,
    onsessioninitialized: (sessionId) => {
      registerSession(
        sessions,
        sessionId,
        {
          transport,
          token,
          baseUrl,
          lastAccessAt: Date.now(),
        },
        config,
      );
    },
  });

  transport.onclose = () => {
    if (transport.sessionId) {
      sessions.delete(transport.sessionId);
    }
  };

  const server = createBuffaloMcpServer({ localTools: false });
  await server.connect(transport);
  return { transport, token, baseUrl, lastAccessAt: Date.now() };
}

async function handleMcpRequest(
  sessions: Map<string, Session>,
  req: IncomingMessage,
  res: ServerResponse,
  config: HttpSecurityConfig,
  validateCredential: CredentialValidator,
): Promise<void> {
  pruneExpiredSessions(sessions, config.sessionTtlMs);

  if (!hostAllowed(req, config)) {
    jsonRpcError(res, 403, -32005, "MCP request host is not allowed.");
    return;
  }

  if (!originAllowed(req, config)) {
    forbiddenOrigin(res);
    return;
  }

  const token = requestCredential(req);

  // Every hosted tool needs a builder token. Reject unauthenticated requests
  // before any MCP work — the HTTP path must not be weaker than stdio, where a
  // missing token already blocks all hosted tools.
  if (!token) {
    unauthorized(res);
    return;
  }

  if (req.method === "GET" || req.method === "DELETE") {
    // SSE streams and explicit teardown both require an established session.
    const sessionId = sessionIdFromRequest(req);
    const session = sessionId ? sessions.get(sessionId) : undefined;
    if (!session) {
      jsonRpcError(res, 400, -32000, "Unknown or missing MCP session id.");
      return;
    }
    if (!credentialsMatch(session.token, token)) {
      unauthorized(res);
      return;
    }
    session.lastAccessAt = Date.now();
    await withHostedRequestContext(
      { token: session.token, baseUrl: session.baseUrl },
      () => session.transport.handleRequest(req, res),
    );
    return;
  }

  if (req.method !== "POST") {
    jsonRpcError(res, 405, -32000, "Method not allowed.");
    return;
  }

  const sessionId = sessionIdFromRequest(req);
  const existing = sessionId ? sessions.get(sessionId) : undefined;

  if (existing) {
    if (!credentialsMatch(existing.token, token)) {
      unauthorized(res);
      return;
    }
    let parsedBody: object | undefined;
    try {
      parsedBody = await readJsonBody(req, config.maxBodyBytes);
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) {
        jsonRpcError(res, 413, -32004, "MCP request body is too large.");
      } else {
        jsonRpcError(res, 400, -32700, "Invalid JSON body.");
      }
      return;
    }
    existing.lastAccessAt = Date.now();
    await withHostedRequestContext(
      { token: existing.token, baseUrl: existing.baseUrl },
      () => existing.transport.handleRequest(req, res, parsedBody),
    );
    return;
  }

  if (sessionId) {
    req.resume();
    jsonRpcError(res, 400, -32000, "Unknown or missing MCP session id.");
    return;
  }

  let parsedBody: object | undefined;
  try {
    parsedBody = await readJsonBody(req, config.maxBodyBytes);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      jsonRpcError(res, 413, -32004, "MCP request body is too large.");
    } else {
      jsonRpcError(res, 400, -32700, "Invalid JSON body.");
    }
    return;
  }

  // Init vs subsequent: an initialize request opens a new session; everything
  // else must carry a known session id.

  if (!isInitializeRequest(parsedBody)) {
    jsonRpcError(
      res,
      400,
      -32000,
      "No valid MCP session id for a non-initialize request.",
    );
    return;
  }

  const sessionBaseUrl = baseUrlOverride() ?? resolveBaseUrl();
  const validation = await validateCredential(token, sessionBaseUrl);
  if (validation === "invalid") {
    unauthorized(res);
    return;
  }
  if (validation === "unavailable") {
    jsonRpcError(
      res,
      503,
      -32006,
      "MCP builder credentials could not be verified right now.",
    );
    return;
  }

  const requestHostValue = requestHost(req);
  if (requestHostValue === undefined) {
    jsonRpcError(res, 403, -32005, "MCP request host is not allowed.");
    return;
  }
  const session = await openSession(
    sessions,
    token,
    sessionBaseUrl,
    requestHostValue,
    config,
  );
  await withHostedRequestContext({ token, baseUrl: session.baseUrl }, () =>
    session.transport.handleRequest(req, res, parsedBody),
  );
}

interface BuffaloHttpRequestListenerDependencies {
  handleMcp?: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  logError?: (message: string, error: Error) => void;
  validateCredential?: CredentialValidator;
}

function logStandaloneMcpError(message: string, error: Error): void {
  // eslint-disable-next-line no-console
  console.error(message, error);
}

async function closeSessions(sessions: Map<string, Session>): Promise<void> {
  const activeSessions = [...sessions.values()];
  sessions.clear();
  await Promise.all(
    activeSessions.map(async (session) => {
      await session.transport.close().catch(() => undefined);
    }),
  );
}

/**
 * Build the standalone adapter's HTTP boundary.
 *
 * The injected handler keeps transport tests at the real HTTP response seam.
 * Production failures are logged locally, while the client receives a fixed
 * message that cannot disclose upstream responses, credentials, or storage.
 */
export function createBuffaloHttpRequestListener({
  logError = logStandaloneMcpError,
  handleMcp,
  validateCredential = validateBuilderCredential,
}: BuffaloHttpRequestListenerDependencies = {}): BuffaloHttpRequestListener {
  const config = createHttpSecurityConfig();
  const sessions = new Map<string, Session>();
  const requestHandler =
    handleMcp ??
    ((req: IncomingMessage, res: ServerResponse) =>
      handleMcpRequest(sessions, req, res, config, validateCredential));
  return Object.assign(
    (req: IncomingMessage, res: ServerResponse): void => {
      // The Host header is untrusted input. A fixed base parses only the
      // request target and prevents malformed Host values from escaping here.
      const url = new URL(req.url ?? "/", "http://localhost");

      if (url.pathname === HEALTH_PATH && req.method === "GET") {
        pruneExpiredSessions(sessions, config.sessionTtlMs);
        writeJson(res, 200, {
          ok: true,
          server: buffaloMcpPackage.name,
          transport: "streamable-http",
          activeSessions: sessions.size,
        });
        return;
      }

      if (url.pathname === MCP_PATH) {
        void requestHandler(req, res).catch((error) => {
          logError(
            "Standalone MCP request failed:",
            error instanceof Error ? error : new Error(String(error)),
          );
          if (!res.headersSent) {
            jsonRpcError(res, 500, -32603, "MCP request failed.");
          } else {
            res.end();
          }
        });
        return;
      }

      jsonRpcError(res, 404, -32601, "Not found.");
    },
    { close: () => closeSessions(sessions) },
  );
}

/**
 * Start the Streamable-HTTP MCP server.
 *
 * Endpoints:
 *   - POST   /mcp     client→server JSON-RPC (initialize opens a session)
 *   - GET    /mcp     server→client SSE stream for an established session
 *   - DELETE /mcp     explicit session teardown
 *   - GET    /health  liveness probe (external MCP is load-bearing — health-check it)
 *
 * Auth: each request must carry Authorization: Bearer bp_... (a Buffalo API
 * key), or the server must have BUFFALO_TOKEN set for single-tenant use. The
 * token is bound to the session and forwarded to the hosted /api/builder/*
 * endpoints exactly as the stdio server does — auth is not weakened.
 */
export async function runHttpServer(): Promise<Server> {
  const port = Number.parseInt(process.env["PORT"] ?? "3334", 10);
  const host = process.env["HOST"] ?? "127.0.0.1";

  const requestListener = createBuffaloHttpRequestListener();
  const httpServer = createServer(requestListener);

  await new Promise<void>((resolve) => {
    httpServer.listen(port, host, resolve);
  });

  const address = httpServer.address();
  const boundPort = isAddressInfo(address) ? address.port : port;
  // eslint-disable-next-line no-console
  console.error(
    `[${buffaloMcpPackage.name}] Streamable-HTTP transport listening on http://${host}:${boundPort}${MCP_PATH} (health: ${HEALTH_PATH})`,
  );

  const shutdown = () => {
    void requestListener.close();
    httpServer.close();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return httpServer;
}
