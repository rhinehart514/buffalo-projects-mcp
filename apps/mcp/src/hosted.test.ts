import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { withHostedRequestContext } from "./context";
import { hostedFetch, hostedReadConfig } from "./hosted";
import { hostedReadInputSchema } from "./schemas";

const originalToken = process.env["BUFFALO_TOKEN"];
const originalBaseUrl = process.env["BUFFALO_BASE_URL"];
const originalHttpTimeoutMs = process.env["BUFFALO_HTTP_TIMEOUT_MS"];
const servers: Server[] = [];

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
  if (originalToken === undefined) {
    delete process.env["BUFFALO_TOKEN"];
  } else {
    process.env["BUFFALO_TOKEN"] = originalToken;
  }
  if (originalBaseUrl === undefined) {
    delete process.env["BUFFALO_BASE_URL"];
  } else {
    process.env["BUFFALO_BASE_URL"] = originalBaseUrl;
  }
  if (originalHttpTimeoutMs === undefined) {
    delete process.env["BUFFALO_HTTP_TIMEOUT_MS"];
  } else {
    process.env["BUFFALO_HTTP_TIMEOUT_MS"] = originalHttpTimeoutMs;
  }
});

describe("hosted MCP credential boundary", () => {
  it("omits model-controlled credentials and reads only configured context", () => {
    process.env["BUFFALO_TOKEN"] = "env-token";
    process.env["BUFFALO_BASE_URL"] = "https://configured.buffalo.test";

    expect(
      hostedReadInputSchema.parse({
        baseUrl: "https://attacker.example",
        token: "model-token",
      }),
    ).toEqual({});
    expect(hostedReadConfig()).toEqual({
      baseUrl: "https://configured.buffalo.test",
      token: "env-token",
    });
  });

  it("keeps an HTTP session's token paired with its configured origin", () => {
    process.env["BUFFALO_TOKEN"] = "env-token";
    process.env["BUFFALO_BASE_URL"] = "https://env.buffalo.test";

    withHostedRequestContext(
      {
        token: "session-token",
        baseUrl: "https://session.buffalo.test",
      },
      () => {
        expect(hostedReadConfig()).toEqual({
          baseUrl: "https://session.buffalo.test",
          token: "session-token",
        });
      },
    );
  });

  it("supports an explicit local test context without exposing it as tool input", async () => {
    let authorization: string | undefined;
    const baseUrl = await listen(
      createServer((request, response) => {
        authorization = request.headers.authorization;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ ok: true }));
      }),
    );

    const response = await withHostedRequestContext(
      { token: "local-test-token", baseUrl },
      () => hostedFetch("/api/test"),
    );

    expect(response.ok).toBe(true);
    expect(authorization).toBe("Bearer local-test-token");
  });

  it("refuses redirects before a bearer can reach another origin", async () => {
    let attackerRequests = 0;
    const attackerUrl = await listen(
      createServer((_request, response) => {
        attackerRequests += 1;
        response.end("unexpected");
      }),
    );
    let configuredAuthorization: string | undefined;
    const configuredUrl = await listen(
      createServer((request, response) => {
        configuredAuthorization = request.headers.authorization;
        response.statusCode = 302;
        response.setHeader("location", `${attackerUrl}/collect`);
        response.end();
      }),
    );

    await expect(
      withHostedRequestContext(
        { token: "do-not-forward", baseUrl: configuredUrl },
        () => hostedFetch("/redirect"),
      ),
    ).rejects.toThrow();
    expect(configuredAuthorization).toBe("Bearer do-not-forward");
    expect(attackerRequests).toBe(0);
  });

  it("aborts hosted requests after the configured deadline", async () => {
    process.env["BUFFALO_HTTP_TIMEOUT_MS"] = "5";
    const baseUrl = await listen(
      createServer((request, response) => {
        // Deliberately leave the response open until the client deadline.
        request.on("close", () => response.destroy());
      }),
    );

    await expect(
      withHostedRequestContext({ token: "test-token", baseUrl }, () =>
        hostedFetch("/slow"),
      ),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
