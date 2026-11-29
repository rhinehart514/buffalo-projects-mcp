import { describe, expect, it } from "vitest";

import {
  candidateToProjectInput,
  createAuthenticatedFetch,
  createHttpProjectReadRepository,
  retryProjectModelChange,
} from "./index";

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
});

describe("authenticated transport", () => {
  it("pins the bearer to the configured origin and refuses redirects", async () => {
    let calls = 0;
    const request = createAuthenticatedFetch({
      baseUrl: "https://buffalo.test",
      token: "bp_test",
      fetchImpl: async (input, init) => {
        calls += 1;
        expect(String(input)).toBe("https://buffalo.test/api/builder/projects");
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer bp_test",
        );
        expect(init?.redirect).toBe("error");
        return new Response("{}");
      },
    });
    expect(() => request("https://outside.test/path")).toThrow("escaped");
    expect(calls).toBe(0);
    await request("/api/builder/projects");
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

describe("Project model revision retries", () => {
  it("rebuilds the change from the latest model after a conflict", async () => {
    let revision = 1;
    let title = "Old title";
    const stored: Array<{ revision: number; title: string }> = [];
    const outcome = await retryProjectModelChange(
      async () => ({ revision, title }),
      async (current) => {
        if (current.revision === 1) {
          revision = 2;
          title = "Concurrent edit";
          return { status: 409 };
        }
        stored.push({
          revision: current.revision,
          title: `${current.title}: updated`,
        });
        return { status: 200 };
      },
      (result) => result.status === 409,
    );
    expect(outcome).toEqual({ result: { status: 200 }, attempts: 2 });
    expect(stored).toEqual([
      { revision: 2, title: "Concurrent edit: updated" },
    ]);
  });

  it.each([200, 403, 409])(
    "stops after the permitted attempts for status %s",
    async (status) => {
      let attempts = 0;
      const outcome = await retryProjectModelChange(
        async () => ({ revision: ++attempts }),
        async () => ({ status }),
        (result) => result.status === 409,
      );
      expect(attempts).toBe(status === 409 ? 2 : 1);
      expect(outcome).toEqual({ result: { status }, attempts });
    },
  );
});

describe("scan creation contract", () => {
  it("creates link-only Projects from source evidence within the hosted input limits", () => {
    const input = candidateToProjectInput({
      title: "t".repeat(501),
      summary: "s".repeat(2001),
      skills: Array.from({ length: 9 }, (_, i) => `skill-${i}`),
      evidenceUrls: [
        "javascript:alert(1)",
        "file:///private/notes",
        ...Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`),
      ],
      githubRepoUrl: "https://github.com/example/repo",
      key: "local-only-source-key",
    });
    expect(input.privacy).toBe("link");
    expect(input.title).toHaveLength(500);
    expect(input.description).toHaveLength(2000);
    expect(input.primarySkills).toHaveLength(8);
    expect(input.evidenceBindings.customUrls).toEqual(
      Array.from({ length: 10 }, (_, i) => `https://example.com/${i}`),
    );
    expect(input).toHaveProperty("githubRepoUrl", "https://github.com/example/repo");
    expect(input).not.toHaveProperty("key");
  });
});
