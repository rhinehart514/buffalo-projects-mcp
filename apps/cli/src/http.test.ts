import { describe, expect, it } from "vitest";

import { boundedFetch } from "@buffalo/project-client";

describe("boundedFetch", () => {
  it("aborts a request at its deadline", async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason);
        });
      });

    await expect(
      boundedFetch("https://buffalo.test", {}, { fetchImpl, timeoutMs: 5 }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("preserves earlier caller cancellation", async () => {
    const controller = new AbortController();
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason);
        });
      });
    const request = boundedFetch(
      "https://buffalo.test",
      { signal: controller.signal },
      { fetchImpl, timeoutMs: 1_000 },
    );

    controller.abort(new Error("caller cancelled"));

    await expect(request).rejects.toThrow("caller cancelled");
  });
});
