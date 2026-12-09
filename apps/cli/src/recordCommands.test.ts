import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseOptions } from "./cliOptions";
import {
  hooksCommand,
  logSessionCommand,
  logWork,
  recallCommand,
  setupCommand,
} from "./recordCommands";

interface LoggedEvent {
  clientId: string;
  kind: string;
  title: string;
}

describe.sequential("logSessionCommand marker ownership", () => {
  const originalCwd = process.cwd();
  const originalFetch = globalThis.fetch;
  const originalToken = process.env["BUFFALO_TOKEN"];
  const originalConfigHome = process.env["BUFFALO_CONFIG_HOME"];
  let root = "";
  let baseSha = "";
  let commitShas: string[] = [];
  // Git hooks (the pre-push gate) export GIT_DIR, GIT_INDEX_FILE and friends.
  // Inherited, they point every git call here at the real repository, so the
  // fixture's init/config/commit would rewrite the branch being pushed.
  let savedGitEnv: Array<[string, string | undefined]> = [];

  function git(...args: string[]): string {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }

  async function commit(subject: string): Promise<string> {
    await writeFile(join(root, "work.txt"), `${subject}\n`, { flag: "a" });
    git("add", "work.txt");
    git("commit", "-q", "-m", subject);
    return git("rev-parse", "HEAD");
  }

  async function markerSha(): Promise<string> {
    const raw = await readFile(join(root, ".buffalo", "session.json"), "utf8");
    const marker: { lastSha: string } = JSON.parse(raw);
    return marker.lastSha;
  }

  function requestBodies(fetchMock: ReturnType<typeof vi.fn>) {
    return fetchMock.mock.calls.map(([input, init]) => {
      expect(String(input)).toBe(
        "https://buffaloprojects.com/api/projects/p1/events",
      );
      const body: { events: LoggedEvent[] } = JSON.parse(
        String((init as RequestInit | undefined)?.body),
      );
      expect(body.events).toHaveLength(1);
      return body.events[0]!;
    });
  }

  beforeEach(async () => {
    savedGitEnv = Object.keys(process.env)
      .filter((key) => key.startsWith("GIT_"))
      .map((key) => [key, process.env[key]]);
    for (const [key] of savedGitEnv) delete process.env[key];
    root = await mkdtemp(join(tmpdir(), "buffalo-cli-session-"));
    process.chdir(root);
    process.env["BUFFALO_TOKEN"] = "bp_test";
    process.env["BUFFALO_CONFIG_HOME"] = root;
    git("init", "-q");
    git("config", "user.email", "cli-test@example.com");
    git("config", "user.name", "CLI Test");
    baseSha = await commit("base");
    await mkdir(join(root, ".buffalo"), { recursive: true });
    await writeFile(
      join(root, ".buffalo", "session.json"),
      JSON.stringify({
        lastSha: baseSha,
        branch: git("branch", "--show-current"),
      }),
    );
    commitShas = [
      await commit("oldest commit"),
      await commit("middle commit"),
      await commit("newest commit"),
    ];
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) {
      delete process.env["BUFFALO_TOKEN"];
    } else {
      process.env["BUFFALO_TOKEN"] = originalToken;
    }
    if (originalConfigHome === undefined) {
      delete process.env["BUFFALO_CONFIG_HOME"];
    } else {
      process.env["BUFFALO_CONFIG_HOME"] = originalConfigHome;
    }
    for (const [key, value] of savedGitEnv) process.env[key] = value;
    await rm(root, { recursive: true, force: true });
  });

  it("stops on a middle non-ok response and advances only through the successful prefix", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      logSessionCommand(parseOptions(["--quiet", "--project", "p1"])),
    ).resolves.toBe(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodies(fetchMock).map((body) => body.clientId)).toEqual([
      `commit:${commitShas[0]}`,
      `commit:${commitShas[1]}`,
    ]);
    await expect(markerSha()).resolves.toBe(commitShas[0]);
  });

  it("does not move the marker when the first write fails", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 503 }));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      logSessionCommand(parseOptions(["--quiet", "--project", "p1"])),
    ).resolves.toBe(0);

    expect(fetchMock).toHaveBeenCalledOnce();
    await expect(markerSha()).resolves.toBe(baseSha);
  });

  it("stops on a thrown fetch and preserves the last contiguous success", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockRejectedValueOnce(new Error("network down"));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      logSessionCommand(parseOptions(["--quiet", "--project", "p1"])),
    ).resolves.toBe(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(markerSha()).resolves.toBe(commitShas[0]);
  });

  it("posts every commit oldest-first and advances to HEAD after full success", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 201 }));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      logSessionCommand(parseOptions(["--quiet", "--project", "p1"])),
    ).resolves.toBe(0);

    expect(requestBodies(fetchMock)).toMatchObject([
      {
        clientId: `commit:${commitShas[0]}`,
        kind: "commit",
        title: "oldest commit",
      },
      {
        clientId: `commit:${commitShas[1]}`,
        kind: "commit",
        title: "middle commit",
      },
      {
        clientId: `commit:${commitShas[2]}`,
        kind: "commit",
        title: "newest commit",
      },
    ]);
    await expect(markerSha()).resolves.toBe(commitShas[2]);
  });

  it("records nothing and exits quietly when the folder has no project", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(logSessionCommand(parseOptions(["--quiet"]))).resolves.toBe(0);

    expect(fetchMock).not.toHaveBeenCalled();
    await expect(markerSha()).resolves.toBe(baseSha);
  });

  it.each(["switch", "rebase", "missing"])(
    "logs only HEAD after a %s invalidates the marker",
    async (change) => {
      if (change === "switch") {
        git("switch", "-c", "other-branch");
      } else {
        await writeFile(
          join(root, ".buffalo", "session.json"),
          JSON.stringify({
            lastSha: change === "missing" ? "0".repeat(40) : commitShas[2],
            branch: git("branch", "--show-current"),
          }),
        );
        if (change === "rebase") git("reset", "--hard", baseSha);
      }
      const head = await commit("new head");
      const fetchMock = vi
        .fn()
        .mockResolvedValue(new Response(null, { status: 201 }));
      globalThis.fetch = fetchMock as typeof fetch;

      await expect(
        logSessionCommand(parseOptions(["--quiet", "--project", "p1"])),
      ).resolves.toBe(0);

      expect(requestBodies(fetchMock)).toEqual([
        expect.objectContaining({
          clientId: `commit:${head}`,
          title: "new head",
        }),
      ]);
      await expect(markerSha()).resolves.toBe(head);
    },
  );
});

describe.sequential("hooks settings safety", () => {
  const originalCwd = process.cwd();
  let root = "";

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "buffalo-cli-hooks-"));
    process.chdir(root);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await rm(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("preserves malformed Claude settings and refuses to overwrite them", async () => {
    const settingsPath = join(root, ".claude", "settings.json");
    await mkdir(join(root, ".claude"), { recursive: true });
    const original = '{"permissions": {"allow": ["Bash"]},';
    await writeFile(settingsPath, original, "utf8");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(hooksCommand("install", parseOptions([]))).resolves.toBe(1);

    await expect(readFile(settingsPath, "utf8")).resolves.toBe(original);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("no changes were made"),
    );
  });
});

describe.sequential("notes and recall on the project timeline", () => {
  const originalToken = process.env["BUFFALO_TOKEN"];
  const originalConfigHome = process.env["BUFFALO_CONFIG_HOME"];
  let root = "";

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "buffalo-cli-notes-"));
    process.env["BUFFALO_TOKEN"] = "bp_test";
    process.env["BUFFALO_CONFIG_HOME"] = root;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalToken === undefined) delete process.env["BUFFALO_TOKEN"];
    else process.env["BUFFALO_TOKEN"] = originalToken;
    if (originalConfigHome === undefined)
      delete process.env["BUFFALO_CONFIG_HOME"];
    else process.env["BUFFALO_CONFIG_HOME"] = originalConfigHome;
    await rm(root, { recursive: true, force: true });
  });

  it("logs a note to the project's events and recalls it by its words", async () => {
    const sent: { url: string; method: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        sent.push({
          url: String(input),
          method: init?.method ?? "GET",
          body: String(init?.body ?? ""),
        });
        return init?.method === "POST"
          ? Response.json({ results: [] })
          : Response.json({
              events: [
                {
                  id: "e1",
                  kind: "note",
                  title: "Shipped the onboarding flow",
                  body: null,
                  at: new Date().toISOString(),
                },
                {
                  id: "e2",
                  kind: "commit",
                  title: "fix typo",
                  body: null,
                  at: new Date().toISOString(),
                },
              ],
              next: null,
            });
      }),
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const options = parseOptions(["--project", "p1", "--json"]);

    await expect(logWork("Shipped the onboarding flow", options)).resolves.toBe(
      0,
    );
    await expect(recallCommand("onboarding", options)).resolves.toBe(0);

    expect(sent[0]).toMatchObject({
      url: "https://buffaloprojects.com/api/projects/p1/events",
      method: "POST",
    });
    expect(JSON.parse(sent[0]!.body)).toMatchObject({
      events: [{ kind: "note", title: "Shipped the onboarding flow" }],
    });
    expect(sent[1]?.url).toBe(
      "https://buffaloprojects.com/api/projects/p1/events?limit=200",
    );
    const recalled = JSON.parse(String(log.mock.calls.at(-1)?.[0]));
    expect(recalled.matches.map((m: { id: string }) => m.id)).toEqual(["e1"]);
  });

  it("asks which project when the folder has none, and lists the ids to pick from", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          projects: [
            {
              project: {
                id: "p1",
                name: "Koda",
                line: "",
                status: "active",
                visibility: "private",
                updatedAt: new Date().toISOString(),
              },
            },
          ],
        }),
      ),
    );
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    const error = await logWork("something", parseOptions([])).catch(
      (thrown: Error & { next?: string }) => thrown,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      message: expect.stringContaining("Which project?"),
    });
    expect(error).toMatchObject({ next: expect.stringContaining("p1  Koda") });
    expect(error).toMatchObject({
      next: expect.stringContaining("buffalo setup --project <id>"),
    });
    cwd.mockRestore();
  });
});

describe.sequential("buffalo setup", () => {
  const originalCwd = process.cwd();
  const originalToken = process.env["BUFFALO_TOKEN"];
  const originalConfigHome = process.env["BUFFALO_CONFIG_HOME"];
  let root = "";

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "buffalo-cli-setup-"));
    process.chdir(root);
    process.env["BUFFALO_TOKEN"] = "bp_test";
    process.env["BUFFALO_CONFIG_HOME"] = root;
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync(
      "git",
      ["remote", "add", "origin", "git@github.com:ada/koda.git"],
      { cwd: root },
    );
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalToken === undefined) delete process.env["BUFFALO_TOKEN"];
    else process.env["BUFFALO_TOKEN"] = originalToken;
    if (originalConfigHome === undefined)
      delete process.env["BUFFALO_CONFIG_HOME"];
    else process.env["BUFFALO_CONFIG_HOME"] = originalConfigHome;
    await rm(root, { recursive: true, force: true });
  });

  it("links the folder by its origin, writes the brief, imports it and adds the hooks in one command", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input));
        asked.push(`${url.pathname}${url.search}`);
        if (url.pathname === "/api/projects/lookup") {
          return Response.json({
            match: { project: { id: "p1" }, source: {} },
          });
        }
        return new Response("# Koda\n\nFree: the repo.", {
          headers: { "x-buffalo-brief": "3" },
        });
      }),
    );
    await writeFile(join(root, "CLAUDE.md"), "# Rules\n", "utf8");
    vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(setupCommand(parseOptions(["--json"]))).resolves.toBe(0);

    expect(asked[0]).toBe(
      `/api/projects/lookup?kind=repo&ref=${encodeURIComponent("git@github.com:ada/koda.git")}`,
    );
    expect(asked[1]).toBe("/api/projects/p1/brief?format=md");
    const state = JSON.parse(
      await readFile(join(root, ".buffalo", "state.json"), "utf8"),
    );
    expect(state.projectId).toBe("p1");
    await expect(
      readFile(join(root, ".buffalo", "context.md"), "utf8"),
    ).resolves.toContain("buffalo-brief v3");
    await expect(readFile(join(root, "CLAUDE.md"), "utf8")).resolves.toBe(
      "# Rules\n\n@.buffalo/context.md\n",
    );
    const settings = JSON.parse(
      await readFile(join(root, ".claude", "settings.json"), "utf8"),
    );
    expect(JSON.stringify(settings.hooks.SessionStart)).toContain(
      "buffalo brief --quiet",
    );

    // Running it again changes nothing it already did.
    await expect(setupCommand(parseOptions(["--json"]))).resolves.toBe(0);
    await expect(readFile(join(root, "CLAUDE.md"), "utf8")).resolves.toBe(
      "# Rules\n\n@.buffalo/context.md\n",
    );
  });

  it("says how to add a project when the login has none", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) =>
        new URL(String(input)).pathname === "/api/projects/lookup"
          ? Response.json({ match: null })
          : Response.json({ projects: [] }),
      ),
    );
    await expect(setupCommand(parseOptions([]))).rejects.toMatchObject({
      next: expect.stringContaining("https://buffaloprojects.com/check"),
    });
  });
});
