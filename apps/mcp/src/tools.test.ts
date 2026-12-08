import { afterEach, describe, expect, it, vi } from "vitest";
import { withHostedRequestContext } from "./context";
import { buffaloTools } from "./tools";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("buffalo.scan_repo root boundary", () => {
  it("rejects an implicit process working directory", async () => {
    vi.stubEnv("BUFFALO_SCAN_CWD", "");

    await expect(buffaloTools["buffalo.scan_repo"].handler({})).rejects.toThrow(
      "requires an explicit cwd",
    );
  });

  it("rejects an unsafe explicit root before scanning", async () => {
    await expect(
      buffaloTools["buffalo.scan_repo"].handler({ cwd: "/" }),
    ).rejects.toThrow("filesystem root");
  });
});

describe("MCP capability surface", () => {
  it("creates projects in the record, reports partial failure, and keys each for a safe retry", async () => {
    const sent: { url: string; body: unknown }[] = [];
    const fetchMock = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        sent.push({ url: String(input), body: JSON.parse(String(init?.body)) });
        return sent.length === 1
          ? Response.json({ project: { id: "created-1" } }, { status: 201 })
          : Response.json({ error: "Unavailable" }, { status: 503 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const projects = [
      { title: "First", description: "A kiln that texts", sourceKey: "k1" },
      { title: "Second" },
    ];
    const result = await withHostedRequestContext(
      { baseUrl: "https://buffalo.test", token: "builder-token" },
      () => buffaloTools["buffalo.add_projects"].handler({ projects }),
    );
    expect(result.created).toEqual([{ title: "First", projectId: "created-1" }]);
    expect(result.failed).toHaveLength(1);
    expect(sent).toEqual([
      {
        url: "https://buffalo.test/api/projects",
        body: { clientId: "scan:k1", name: "First", line: "A kiln that texts" },
      },
      {
        url: "https://buffalo.test/api/projects",
        body: { clientId: "scan:mcp:Second", name: "Second", line: "" },
      },
    ]);
  });

  it("does not publish retired tools", () => {
    const names = Object.keys(buffaloTools);
    for (const retired of [
      "buffalo.match_opportunities",
      "buffalo.log_work",
      "buffalo.list_work",
      "buffalo.get_work_summary",
      "buffalo.request_vouch",
      "buffalo.update_project",
      "buffalo.save_ask",
      "buffalo.project_model_change",
      "buffalo.agent_task_request",
    ]) {
      expect(names).not.toContain(retired);
    }
  });
});
