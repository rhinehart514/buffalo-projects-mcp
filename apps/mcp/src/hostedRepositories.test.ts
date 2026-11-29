import { describe, expect, it } from "vitest";
import { createHttpProjectReadRepository } from "@buffalo/project-client";

describe("MCP hosted project repository", () => {
  it("parses sparse project responses and encodes project IDs", async () => {
    const calls: string[] = [];
    const repository = createHttpProjectReadRepository({
      baseUrl: "https://buffaloprojects.com/",
      token: "bp_test",
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(
          JSON.stringify({
            project: {
              id: "project-1",
              builderId: "builder-1",
              title: "Sparse project",
              description: null,
              privacy: null,
              order: 2,
              pageConfig: {
                showMetrics: true,
                showActivity: false,
                showCanvas: false,
                featuredMilestoneIds: [],
              },
              createdAt: "2026-08-25T00:00:00.000Z",
              lastActiveAt: "2026-08-25T00:00:00.000Z",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    await expect(repository.get("/project one/")).resolves.toMatchObject({
      id: "project-1",
      title: "Sparse project",
      privacy: "private",
      order: 2,
      pageConfig: {
        showMetrics: true,
        showActivity: false,
      },
    });
    expect(calls).toEqual([
      "https://buffaloprojects.com/api/builder/projects/project%20one",
    ]);
  });

  it("preserves not-found and hosted failure behavior", async () => {
    let call = 0;
    const repository = createHttpProjectReadRepository({
      baseUrl: "https://buffaloprojects.com",
      fetchImpl: async () => {
        call += 1;
        return call === 1
          ? new Response(null, { status: 404 })
          : new Response(null, { status: 503 });
      },
    });

    await expect(repository.get("missing")).resolves.toBeNull();
    await expect(repository.list()).rejects.toMatchObject({
      kind: "server",
      status: 503,
    });
  });
});
