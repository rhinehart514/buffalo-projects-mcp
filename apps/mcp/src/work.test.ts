import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchVelocityBuilder,
  sourceBucket,
  stableWorkOperationId,
  summarizeVelocity,
} from "./work";
import { withHostedRequestContext } from "./context";

describe("MCP work helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps operation IDs stable and honors explicit IDs", () => {
    const input = {
      title: "Shipped a feature",
      note: "A real outcome",
      projectId: "project-1",
      sourceUrl: "https://example.com/work",
    };

    expect(stableWorkOperationId(input)).toBe(stableWorkOperationId(input));
    expect(
      stableWorkOperationId({ ...input, operationId: "provided-id" }),
    ).toBe("provided-id");
  });

  it("groups source variants into stable velocity buckets", () => {
    expect(sourceBucket("github_commit")).toBe("github");
    expect(sourceBucket("github_release")).toBe("github");
    expect(sourceBucket("mcp")).toBe("mcp");
    expect(sourceBucket("unknown")).toBe("manual");
  });

  it("summarizes recent entries by source and active day", () => {
    const summary = summarizeVelocity(
      [
        {
          id: "one",
          title: "MCP work",
          source: "mcp",
          dateKey: "2026-08-25",
          visibility: "private",
        },
        {
          id: "two",
          title: "GitHub work",
          source: "github_commit",
          dateKey: "2026-08-24",
          visibility: "public",
        },
      ],
      30,
    );

    expect(summary).toMatchObject({
      totalEntries: 2,
      activeDays: 2,
      bySource: { mcp: 1, github: 1 },
      byDay: { "2026-08-24": 1, "2026-08-25": 1 },
    });
  });

  it("reads only the count projection for the profile-card vouch total", async () => {
    const fetchMock = vi.fn(
      async (input: string | URL | Request, _init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/builder/me")) {
        return Response.json({
          builder: {
            name: "Builder",
            handle: "builder",
            oneLiner: "Ships useful work.",
          },
        });
      }
      if (url.endsWith("/api/builder/me/vouches?view=count")) {
        return Response.json({ count: 2 });
      }
      return Response.json({ error: "unexpected endpoint" }, { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      withHostedRequestContext(
        {
          baseUrl: "https://buffalo.test",
          token: "builder-token",
        },
        () => fetchVelocityBuilder(),
      ),
    ).resolves.toMatchObject({
      handle: "builder",
      vouchCount: 2,
    });
    const countCall = fetchMock.mock.calls.find(([input]) =>
      String(input).endsWith("/api/builder/me/vouches?view=count"),
    );
    expect(countCall).toBeDefined();
    expect(new Headers(countCall?.[1]?.headers).get("authorization")).toBe(
      "Bearer builder-token",
    );
    expect(countCall?.[1]).toMatchObject({ redirect: "error" });
  });

  it.each([
    {
      name: "genuine zero",
      countResponse: Response.json({ count: 0 }),
      expectedCount: 0,
    },
    {
      name: "unavailable count",
      countResponse: Response.json(
        { error: "Vouch count unavailable" },
        { status: 503 },
      ),
      expectedCount: undefined,
    },
  ])(
    "does not turn $name into a false profile total",
    async ({ countResponse, expectedCount }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          const url = String(input);
          if (url.endsWith("/api/builder/me")) {
            return Response.json({
              builder: { name: "Builder", handle: "builder" },
            });
          }
          return countResponse.clone();
        }),
      );

      const builder = await withHostedRequestContext(
        {
          baseUrl: "https://buffalo.test",
          token: "builder-token",
        },
        () => fetchVelocityBuilder(),
      );

      expect(builder).toMatchObject({ handle: "builder" });
      if (expectedCount === undefined) {
        expect(builder).not.toHaveProperty("vouchCount");
      } else {
        expect(builder).toHaveProperty("vouchCount", expectedCount);
      }
    },
  );
});
