import { describe, expect, it } from "vitest";

import {
  candidateToProjectInput,
  createAuthenticatedFetch,
  createHttpProjectReadRepository,
} from "./index";
import { hostedRequestError } from "./hosted";

describe("HTTP project read repository", () => {
  it("aborts a hosted request after the configured deadline", async () => {
    const repository = createHttpProjectReadRepository({
      baseUrl: "https://buffalo.test",
      timeoutMs: 5,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason);
          });
        }),
    });

    await expect(repository.list()).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });

  it("reads the record's projects and one project, encoding the id", async () => {
    const summary = {
      id: "p1",
      name: "Kiln",
      line: "Pottery kilns that text you",
      status: "active",
      visibility: "private",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const project = { ...summary, revision: 3 };
    const calls: string[] = [];
    const repository = createHttpProjectReadRepository({
      baseUrl: "https://buffalo.test/",
      token: "bpk_test",
      fetchImpl: async (input) => {
        calls.push(String(input));
        if (String(input).endsWith("/missing")) {
          return new Response(null, { status: 404 });
        }
        return Response.json(
          String(input).endsWith("/api/projects")
            ? { projects: [{ project, state: {} }], people: {} }
            : { project, state: {}, recent: [] },
        );
      },
    });
    await expect(repository.list()).resolves.toEqual([summary]);
    await expect(repository.get("/p 1/")).resolves.toEqual(summary);
    await expect(repository.get("missing")).resolves.toBeNull();
    expect(calls).toEqual([
      "https://buffalo.test/api/projects",
      "https://buffalo.test/api/projects/p%201",
      "https://buffalo.test/api/projects/missing",
    ]);
  });

  it("names the hosted failure", async () => {
    const repository = createHttpProjectReadRepository({
      baseUrl: "https://buffalo.test",
      fetchImpl: async () => new Response(null, { status: 503 }),
    });
    await expect(repository.list()).rejects.toMatchObject({
      kind: "server",
      status: 503,
    });
  });
});

describe("authenticated transport", () => {
  it("pins the bearer to the configured origin and refuses redirects", async () => {
    let calls = 0;
    const request = createAuthenticatedFetch({
      baseUrl: "https://buffalo.test",
      token: "bp_test",
      fetchImpl: async (input, init) => {
        calls += 1;
        expect(String(input)).toBe("https://buffalo.test/api/projects");
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer bp_test",
        );
        expect(init?.redirect).toBe("error");
        return new Response("{}");
      },
    });
    expect(() => request("https://outside.test/path")).toThrow("escaped");
    expect(calls).toBe(0);
    await request("/api/projects");
    expect(calls).toBe(1);
  });

  it.each(["https://user:secret@buffalo.test", "ftp://buffalo.test"])(
    "rejects a credential-bearing or non-HTTP destination: %s",
    (baseUrl) => {
      expect(() =>
        createAuthenticatedFetch({ baseUrl, token: "bp_test" }),
      ).toThrow("HTTP(S) origin without credentials");
    },
  );

  it.each([
    "//outside.test/path",
    "https://buffalo.test.outside.test/path",
    "http://buffalo.test/path",
    "https://buffalo.test:444/path",
  ])("refuses a path that changes the credential's origin: %s", (path) => {
    let reachedNetwork = false;
    const request = createAuthenticatedFetch({
      baseUrl: "https://buffalo.test",
      token: "bp_test",
      fetchImpl: async () => {
        reachedNetwork = true;
        return new Response();
      },
    });
    expect(() => request(path)).toThrow("escaped");
    expect(reachedNetwork).toBe(false);
  });
});

describe("scan creation contract", () => {
  it("creates a project from a candidate's name and line, keyed for a safe retry", () => {
    const input = candidateToProjectInput({
      title: ` ${"t".repeat(300)} `,
      summary: "s".repeat(400),
      key: "repo:github.com/example/repo",
    });
    expect(input.clientId).toBe("scan:repo:github.com/example/repo");
    expect(input.name.length).toBeLessThanOrEqual(120);
    expect(input.name.startsWith("t")).toBe(true);
    expect(input.line?.length).toBeLessThan(400);
  });
});

function response(status: number, headers: Record<string, string> = {}) {
  return {
    status,
    headers: { get: (name: string) => headers[name] ?? null },
  };
}

describe("hostedRequestError", () => {
  it("recognizes a firewall response before treating 429 as rate limiting", () => {
    const error = hostedRequestError(
      response(429, { "x-vercel-mitigated": "challenge" }),
      "load projects",
    );

    expect(error.kind).toBe("firewall");
    expect(error.status).toBe(429);
  });

  it("classifies auth and server failures for adapter callers", () => {
    expect(hostedRequestError(response(401), "save work").kind).toBe(
      "unauthorized",
    );
    expect(hostedRequestError(response(503), "save work").kind).toBe("server");
    expect(hostedRequestError(response(429), "save work").kind).toBe(
      "rate_limited",
    );
    expect(hostedRequestError(response(418), "save work").kind).toBe("unknown");
  });
});
