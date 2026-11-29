import { describe, expect, it } from "vitest";
import { createHttpProjectReadRepository } from "@buffalo/project-client";
import { createHttpProjectSyncRepository } from "./hostedRepositories";

describe("CLI hosted project repositories", () => {
  it("round-trips project markdown with auth and conflict fields intact", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      if (init?.method === "PUT") {
        return new Response(
          JSON.stringify({ markdown: init.body, hash: "next-hash" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ markdown: "# Local project", hash: "old-hash" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const repository = createHttpProjectSyncRepository({
      baseUrl: "https://buffaloprojects.com/",
      projectId: "project/one",
      token: "bp_test",
      fetchImpl,
    });

    await expect(repository.read()).resolves.toEqual({
      markdown: "# Local project",
      hash: "old-hash",
      url: undefined,
      updatedAt: undefined,
    });
    await expect(
      repository.write("# Updated", {
        force: true,
        lastPulledHash: "old-hash",
      }),
    ).resolves.toMatchObject({ hash: "next-hash" });

    expect(calls[0]?.url).toBe(
      "https://buffaloprojects.com/api/buffalo/projects/project%2Fone/project-md",
    );
    expect(calls[0]?.init?.headers).toMatchObject({
      authorization: "Bearer bp_test",
    });
    expect(JSON.parse(String(calls[1]?.init?.body))).toMatchObject({
      markdown: "# Updated",
      force: true,
      lastPulledHash: "old-hash",
    });
  });

  it("parses sparse project reads and preserves not-found responses", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/missing")) {
        return new Response(null, { status: 404 });
      }
      return new Response(
        JSON.stringify({
          projects: [
            {
              id: "project-1",
              builderId: "builder-1",
              title: "Sparse project",
              description: null,
              privacy: null,
              order: 3,
              builderRole: "Builder",
              applicationAssets: {
                resumeBullet: "Built the hosted project.",
              },
              shareToken: "server-only-share-credential",
              createdAt: "2026-08-25T00:00:00.000Z",
              lastActiveAt: "2026-08-25T00:00:00.000Z",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const repository = createHttpProjectReadRepository({
      baseUrl: "https://buffaloprojects.com",
      fetchImpl,
    });

    const projects = await repository.list();
    expect(projects).toMatchObject([
      {
        id: "project-1",
        title: "Sparse project",
        privacy: "private",
        order: 3,
        builderRole: "Builder",
      },
    ]);
    expect(projects[0]).not.toHaveProperty("applicationAssets");
    expect(projects[0]).not.toHaveProperty("shareToken");
    await expect(repository.get("missing")).resolves.toBeNull();
  });

  it("validates hosted payloads and encodes project IDs", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({
          project: {
            id: "project-1",
            builderId: "builder-1",
            title: "Hosted project",
            privacy: "private",
            createdAt: "2026-08-25T00:00:00.000Z",
            lastActiveAt: "2026-08-25T00:00:00.000Z",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const repository = createHttpProjectReadRepository({
      baseUrl: "https://buffaloprojects.com/",
      token: "bp_test",
      fetchImpl,
    });

    await expect(repository.get("/project one/")).resolves.toMatchObject({
      id: "project-1",
      title: "Hosted project",
    });
    expect(calls).toEqual([
      "https://buffaloprojects.com/api/builder/projects/project%20one",
    ]);
  });

  it("surfaces hosted read, write, and malformed-payload failures", async () => {
    const failingRead = createHttpProjectReadRepository({
      baseUrl: "https://buffaloprojects.com",
      fetchImpl: async () => new Response(null, { status: 503 }),
    });
    await expect(failingRead.list()).rejects.toMatchObject({
      kind: "server",
      status: 503,
    });

    const failingWrite = createHttpProjectSyncRepository({
      baseUrl: "https://buffaloprojects.com",
      projectId: "project-1",
      fetchImpl: async () => new Response("conflict detail", { status: 409 }),
    });
    await expect(failingWrite.write("# Changed")).rejects.toMatchObject({
      kind: "unknown",
      status: 409,
      message: expect.stringContaining("conflict detail"),
    });

    const malformedRead = createHttpProjectSyncRepository({
      baseUrl: "https://buffaloprojects.com",
      projectId: "project-1",
      fetchImpl: async () =>
        new Response(JSON.stringify({ markdown: "# Missing hash" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    await expect(malformedRead.read()).rejects.toThrow(
      "Hosted sync response did not include markdown and hash.",
    );

    const malformedProjectList = createHttpProjectReadRepository({
      baseUrl: "https://buffaloprojects.com",
      fetchImpl: async () =>
        new Response(JSON.stringify({ project: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    await expect(malformedProjectList.list()).rejects.toThrow();
  });

  it("aborts hosted project sync after the configured deadline", async () => {
    const repository = createHttpProjectSyncRepository({
      baseUrl: "https://buffaloprojects.com",
      projectId: "project-1",
      timeoutMs: 5,
      fetchImpl: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason);
          });
        }),
    });

    await expect(repository.read()).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });

  it("passes along what became of the asks a pushed file named", async () => {
    const repository = createHttpProjectSyncRepository({
      baseUrl: "https://buffaloprojects.com",
      projectId: "project-1",
      fetchImpl: async () =>
        Response.json({
          markdown: "# Changed",
          hash: "h",
          asks: { drafted: 1, skipped: ["Studio hours: too many open asks"] },
        }),
    });
    await expect(repository.write("# Changed")).resolves.toMatchObject({
      asks: { drafted: 1, skipped: ["Studio hours: too many open asks"] },
    });
    const plain = createHttpProjectSyncRepository({
      baseUrl: "https://buffaloprojects.com",
      projectId: "project-1",
      fetchImpl: async () =>
        Response.json({ markdown: "# Changed", hash: "h", asks: "nonsense" }),
    });
    expect(await plain.write("# Changed")).not.toHaveProperty("asks");
  });
});
