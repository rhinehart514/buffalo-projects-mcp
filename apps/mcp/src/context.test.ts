import { afterEach, describe, expect, it } from "vitest";

import {
  contextBaseUrl,
  contextToken,
  resolveBaseUrl,
  resolveToken,
  withHostedRequestContext,
} from "./context";

const originalToken = process.env["BUFFALO_TOKEN"];
const originalBaseUrl = process.env["BUFFALO_BASE_URL"];

afterEach(() => {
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
});

describe("hosted request context", () => {
  it("resolves request context before environment", () => {
    process.env["BUFFALO_TOKEN"] = "env-token";
    process.env["BUFFALO_BASE_URL"] = "https://env.example";

    withHostedRequestContext(
      { token: "session-token", baseUrl: "https://session.example" },
      () => {
        expect(resolveToken()).toBe("session-token");
        expect(resolveBaseUrl()).toBe("https://session.example");
        expect(contextToken()).toBe("session-token");
        expect(contextBaseUrl()).toBe("https://session.example");
      },
    );
  });

  it("keeps overlapping asynchronous builders isolated and releases their context", async () => {
    process.env["BUFFALO_TOKEN"] = "env-token";
    const observed = await Promise.all(
      ["builder-a", "builder-b"].map((token) =>
        withHostedRequestContext(
          { token, baseUrl: `https://${token}.example` },
          async () => {
            await Promise.resolve();
            return { token: resolveToken(), baseUrl: resolveBaseUrl() };
          },
        ),
      ),
    );
    expect(observed).toEqual([
      { token: "builder-a", baseUrl: "https://builder-a.example" },
      { token: "builder-b", baseUrl: "https://builder-b.example" },
    ]);
    expect(contextToken()).toBeUndefined();
    expect(contextBaseUrl()).toBeUndefined();
    expect(resolveToken()).toBe("env-token");
  });

  it("restores the outer builder after a nested request fails", async () => {
    await withHostedRequestContext({ token: "outer" }, async () => {
      await expect(
        withHostedRequestContext({ token: "inner" }, async () => {
          await Promise.resolve();
          expect(resolveToken()).toBe("inner");
          throw new Error("request failed");
        }),
      ).rejects.toThrow("request failed");
      expect(resolveToken()).toBe("outer");
    });
    expect(contextToken()).toBeUndefined();
  });
});
