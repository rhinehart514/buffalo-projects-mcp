import { describe, expect, it } from "vitest";

import {
  createAuthenticatedFetch,
  listProjects,
} from "./index";
import { hostedRequestError } from "./hosted";

describe("listProjects", () => {
  it("aborts a hosted request after the configured deadline", async () => {
    await expect(
      listProjects({
        baseUrl: "https://buffalo.test",
        timeoutMs: 5,
        fetchImpl: (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(init.signal?.reason);
            });
          }),
      }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("reads the record's projects, keeping only what its callers use", async () => {
    const summary = {
      id: "p1",
      name: "Kiln",
      line: "Pottery kilns that text you",
      status: "active",
      visibility: "private",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const calls: string[] = [];
    await expect(
      listProjects({
        baseUrl: "https://buffalo.test/",
        token: "bpk_test",
        fetchImpl: async (input) => {
          calls.push(String(input));
          return Response.json({
            projects: [{ project: { ...summary, revision: 3 }, state: {} }],
            people: {},
          });
        },
      }),
    ).resolves.toEqual([summary]);
    expect(calls).toEqual(["https://buffalo.test/api/projects"]);
  });

  it("names the hosted failure", async () => {
    await expect(
      listProjects({
        baseUrl: "https://buffalo.test",
        fetchImpl: async () => new Response(null, { status: 503 }),
      }),
    ).rejects.toMatchObject({ kind: "server", status: 503 });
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

describe("hostedRequestError", () => {
  it("classifies auth and server failures for adapter callers", () => {
    expect(hostedRequestError({ status: 401 }, "save work").kind).toBe(
      "unauthorized",
    );
    expect(hostedRequestError({ status: 503 }, "save work").kind).toBe("server");
    expect(hostedRequestError({ status: 429 }, "save work").kind).toBe(
      "rate_limited",
    );
    expect(hostedRequestError({ status: 403 }, "save work", "no").message).toContain(
      "Server said: no",
    );
    expect(hostedRequestError({ status: 404 }, "save work").kind).toBe("not_found");
    expect(hostedRequestError({ status: 422 }, "save work").kind).toBe("invalid");
    expect(hostedRequestError({ status: 409 }, "save work").kind).toBe("conflict");
    expect(hostedRequestError({ status: 418 }, "save work").kind).toBe("unknown");
  });
});
