import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createBuffaloHttpRequestListener } from "./http";
import { originAllowed, type HttpSecurityConfig } from "./httpSecurity";

const servers: Server[] = [];
type ListenerOptions = NonNullable<
  Parameters<typeof createBuffaloHttpRequestListener>[0]
>;

function isAddressInfo(
  address: AddressInfo | string | null,
): address is AddressInfo {
  return address !== null && typeof address === "object";
}

async function listen(server: Server): Promise<string> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!isAddressInfo(address)) {
        throw new Error("Test server did not bind.");
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
  );
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const initializeMessage = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "http-security-test", version: "0.0.0" },
  },
};

const listToolsMessage = {
  jsonrpc: "2.0",
  id: 2,
  method: "tools/list",
  params: {},
};

function alwaysValidCredential(
  _token: string,
  _baseUrl: string,
): Promise<"valid"> {
  return Promise.resolve("valid");
}

function createTestListener(
  options: ListenerOptions = {},
): ReturnType<typeof createBuffaloHttpRequestListener> {
  vi.stubEnv("HOST", "127.0.0.1");
  return createBuffaloHttpRequestListener({
    validateCredential: alwaysValidCredential,
    ...options,
  });
}

async function sendInitializeRequest(
  origin: string,
  token: string | undefined,
  headers: Record<string, string> = {},
): Promise<Response> {
  const requestHeaders = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    origin,
  });
  for (const [key, value] of Object.entries(headers)) {
    requestHeaders.set(key, value);
  }
  if (token) {
    requestHeaders.set("authorization", `Bearer ${token}`);
  }
  return fetch(`${origin}/mcp`, {
    method: "POST",
    headers: requestHeaders,
    body: JSON.stringify(initializeMessage),
  });
}

async function initializeSession(
  origin: string,
  token: string | undefined,
  headers: Record<string, string> = {},
): Promise<{ response: Response; sessionId: string }> {
  const response = await sendInitializeRequest(origin, token, headers);
  const sessionId = response.headers.get("mcp-session-id");
  if (!sessionId) {
    throw new Error(
      `MCP initialize did not return a session id (${response.status}).`,
    );
  }
  return { response, sessionId };
}

async function sendSessionMessage(
  origin: string,
  sessionId: string,
  token: string | undefined,
  message = listToolsMessage,
): Promise<Response> {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-session-id": sessionId,
  });
  if (token) {
    headers.set("authorization", `Bearer ${token}`);
  }
  return fetch(`${origin}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(message),
  });
}

async function sendMessageWithHost(
  origin: string,
  host: string,
): Promise<{ body: unknown; status: number }> {
  const url = new URL(`${origin}/mcp`);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: url.hostname,
        path: url.pathname,
        port: url.port,
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          authorization: "Bearer bp_host",
          "content-type": "application/json",
          host,
          origin,
        },
      },
      (response) => {
        const chunks: string[] = [];
        response.setEncoding("utf8");
        response.on("data", (chunk) => chunks.push(String(chunk)));
        response.on("end", () => {
          const body: unknown = JSON.parse(chunks.join(""));
          resolve({
            body,
            status: response.statusCode ?? 0,
          });
        });
      },
    );
    request.on("error", reject);
    request.end(JSON.stringify(initializeMessage));
  });
}

describe("standalone MCP HTTP boundary", () => {
  it("rejects requests without Origin on a network-facing binding", () => {
    const config: HttpSecurityConfig = {
      host: "0.0.0.0",
      allowedOrigins: new Set(["https://app.example.com"]),
      allowedHosts: new Set(["mcp.example.com"]),
      maxBodyBytes: 1_048_576,
      maxSessions: 100,
      sessionTtlMs: 60_000,
    };
    // SAFETY: originAllowed reads only the headers field from this test request.
    const request = { headers: {} } as IncomingMessage;
    expect(originAllowed(request, config)).toBe(false);
  });

  it("does not expose local filesystem tools to HTTP builders", async () => {
    const server = createServer(createTestListener());
    const origin = await listen(server);
    const session = await initializeSession(origin, "bp_remote");
    const response = await sendSessionMessage(
      origin,
      session.sessionId,
      "bp_remote",
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    for (const name of [
      "buffalo.scan_repo",
      "buffalo.find_projects",
      "buffalo.refresh_projects",
      "buffalo.build_resume_brief",
      "buffalo.build_evidence_graph",
    ]) {
      expect(body).not.toContain(name);
    }
    expect(body).toContain("buffalo.list_projects");
  });

  it("does not parse an untrusted Host header as the URL base", async () => {
    const server = createServer(createTestListener());
    const origin = new URL(await listen(server));
    const response = await new Promise<{ status: number; body: string }>(
      (resolve, reject) => {
        const request = httpRequest(
          {
            hostname: origin.hostname,
            port: Number(origin.port),
            path: "/health",
            headers: { host: "[" },
          },
          (incoming) => {
            const chunks: Buffer[] = [];
            incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
            incoming.on("end", () =>
              resolve({
                status: incoming.statusCode ?? 0,
                body: Buffer.concat(chunks).toString("utf8"),
              }),
            );
          },
        );
        request.on("error", reject);
        request.end();
      },
    );

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({ ok: true });
  });

  it("logs an internal failure without exposing its message to the client", async () => {
    const internalFailure = new Error(
      "private upstream response, collection name, and bearer detail",
    );
    const logError = vi.fn();
    const server = createServer(
      createTestListener({
        handleMcp: async () => {
          throw internalFailure;
        },
        logError,
      }),
    );
    const origin = await listen(server);

    const response = await fetch(`${origin}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer bp_test" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
    });
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      jsonrpc: "2.0",
      error: { code: -32603, message: "MCP request failed." },
      id: null,
    });
    expect(JSON.stringify(body)).not.toContain("private upstream");
    expect(logError).toHaveBeenCalledWith(
      "Standalone MCP request failed:",
      internalFailure,
    );
  });

  it("requires the credential bound during initialize on every session request", async () => {
    const server = createServer(createTestListener());
    const origin = await listen(server);

    const initialized = await initializeSession(origin, "bp_session_a");
    expect(initialized.response.status).toBe(200);

    const mismatched = await sendSessionMessage(
      origin,
      initialized.sessionId,
      "bp_session_b",
    );
    expect(mismatched.status).toBe(401);
    await expect(mismatched.json()).resolves.toMatchObject({
      error: { code: -32001 },
    });

    const mismatchedGet = await fetch(`${origin}/mcp`, {
      headers: {
        accept: "application/json, text/event-stream",
        authorization: "Bearer bp_session_b",
        "mcp-session-id": initialized.sessionId,
      },
    });
    expect(mismatchedGet.status).toBe(401);

    const mismatchedDelete = await fetch(`${origin}/mcp`, {
      method: "DELETE",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: "Bearer bp_session_b",
        "mcp-session-id": initialized.sessionId,
      },
    });
    expect(mismatchedDelete.status).toBe(401);

    const matching = await sendSessionMessage(
      origin,
      initialized.sessionId,
      "bp_session_a",
    );
    expect(matching.status).toBe(200);

    const closed = await fetch(`${origin}/mcp`, {
      method: "DELETE",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: "Bearer bp_session_a",
        "mcp-session-id": initialized.sessionId,
      },
    });
    expect(closed.status).toBe(200);
  });

  it("requires a bearer header even when BUFFALO_TOKEN is configured", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bp_single_tenant");
    const server = createServer(createTestListener());
    const origin = await listen(server);

    const denied = await sendInitializeRequest(origin, undefined);
    expect(denied.status).toBe(401);
  });

  it("verifies credentials before allocating sessions", async () => {
    vi.stubEnv("MCP_MAX_SESSIONS", "1");
    const listener = createTestListener({
      validateCredential: async (token) =>
        token === "bp_valid" ? "valid" : "invalid",
    });
    const server = createServer(listener);
    const origin = await listen(server);

    const invalidResponses = await Promise.all(
      Array.from({ length: 3 }, (_, index) =>
        sendInitializeRequest(origin, `bp_invalid_${index}`),
      ),
    );
    expect(invalidResponses.map((response) => response.status)).toEqual([
      401, 401, 401,
    ]);
    expect(
      invalidResponses.map((response) =>
        response.headers.get("mcp-session-id"),
      ),
    ).toEqual([null, null, null]);

    const valid = await initializeSession(origin, "bp_valid");
    expect(valid.response.status).toBe(200);
    const health = await fetch(`${origin}/health`);
    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toMatchObject({ activeSessions: 1 });

    const closed = await fetch(`${origin}/mcp`, {
      method: "DELETE",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: "Bearer bp_valid",
        "mcp-session-id": valid.sessionId,
      },
    });
    expect(closed.status).toBe(200);
  });

  it("rejects browser-origin requests that are not explicitly trusted", async () => {
    const server = createServer(createTestListener());
    const origin = await listen(server);

    const response = await fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: "Bearer bp_origin",
        origin: "https://attacker.example",
      },
      body: JSON.stringify(initializeMessage),
    });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: -32003 },
    });
  });

  it("rejects a DNS-rebinding style host header even with a local origin", async () => {
    const server = createServer(createTestListener());
    const origin = await listen(server);

    const response = await sendMessageWithHost(origin, "attacker.example");

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      error: { code: -32005 },
    });
  });

  it("rejects oversized JSON bodies before handing them to the MCP SDK", async () => {
    const server = createServer(createTestListener());
    const origin = await listen(server);
    const oversized = JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
      padding: "x".repeat(1_048_577),
    });

    const response = await fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization: "Bearer bp_body_limit",
      },
      body: oversized,
    });

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: -32004 },
    });
  });

  it("caps sessions per credential without evicting another builder", async () => {
    vi.stubEnv("MCP_MAX_SESSIONS", "1");
    const server = createServer(createTestListener());
    const origin = await listen(server);

    const first = await initializeSession(origin, "bp_first");
    const second = await initializeSession(origin, "bp_second");

    const retainedFirst = await sendSessionMessage(
      origin,
      first.sessionId,
      "bp_first",
    );
    expect(retainedFirst.status).toBe(200);

    const retained = await sendSessionMessage(
      origin,
      second.sessionId,
      "bp_second",
    );
    expect(retained.status).toBe(200);

    const third = await initializeSession(origin, "bp_first");
    const evicted = await sendSessionMessage(
      origin,
      first.sessionId,
      "bp_first",
    );
    expect(evicted.status).toBe(400);
    expect(
      (await sendSessionMessage(origin, third.sessionId, "bp_first")).status,
    ).toBe(200);
    expect(
      (await sendSessionMessage(origin, second.sessionId, "bp_second")).status,
    ).toBe(200);

    const closed = await fetch(`${origin}/mcp`, {
      method: "DELETE",
      headers: {
        accept: "application/json, text/event-stream",
        authorization: "Bearer bp_second",
        "mcp-session-id": second.sessionId,
      },
    });
    expect(closed.status).toBe(200);
  });

  it("expires inactive sessions after the configured TTL", async () => {
    vi.stubEnv("MCP_SESSION_TTL_MS", "1000");
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const server = createServer(createTestListener());
    const origin = await listen(server);

    const initialized = await initializeSession(origin, "bp_expiring");
    now.mockReturnValue(11_001);

    const expired = await sendSessionMessage(
      origin,
      initialized.sessionId,
      "bp_expiring",
    );
    expect(expired.status).toBe(400);
  });

  it("refuses non-loopback binding without explicit network and origin policy", () => {
    vi.stubEnv("HOST", "0.0.0.0");
    vi.stubEnv("MCP_ALLOW_NETWORK", "false");
    vi.stubEnv("MCP_ALLOWED_ORIGINS", "");
    vi.stubEnv("MCP_ALLOWED_HOSTS", "");

    expect(() => createBuffaloHttpRequestListener()).toThrow(
      /MCP_ALLOW_NETWORK/,
    );
  });

  it("closes active sessions when the returned listener is closed", async () => {
    const listener = createTestListener();
    const server = createServer(listener);
    const origin = await listen(server);
    const initialized = await initializeSession(origin, "bp_close");

    await listener.close();

    const closedSession = await sendSessionMessage(
      origin,
      initialized.sessionId,
      "bp_close",
    );
    expect(closedSession.status).toBe(400);
    const health = await fetch(`${origin}/health`);
    await expect(health.json()).resolves.toMatchObject({ activeSessions: 0 });
  });
});
