import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseOptions } from "./cliOptions";
import { hooksCommand, logSessionCommand } from "./recordCommands";

interface LoggedRequest {
  operationId: string;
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
    return fetchMock.mock.calls.map(([, init]) => {
      const body: LoggedRequest = JSON.parse(
        String((init as RequestInit | undefined)?.body),
      );
      return body;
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

    await expect(logSessionCommand(parseOptions(["--quiet"]))).resolves.toBe(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodies(fetchMock).map((body) => body.operationId)).toEqual([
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

    await expect(logSessionCommand(parseOptions(["--quiet"]))).resolves.toBe(0);

    expect(fetchMock).toHaveBeenCalledOnce();
    await expect(markerSha()).resolves.toBe(baseSha);
  });

  it("stops on a thrown fetch and preserves the last contiguous success", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockRejectedValueOnce(new Error("network down"));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(logSessionCommand(parseOptions(["--quiet"]))).resolves.toBe(0);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(markerSha()).resolves.toBe(commitShas[0]);
  });

  it("posts every commit oldest-first and advances to HEAD after full success", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 201 }));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(logSessionCommand(parseOptions(["--quiet"]))).resolves.toBe(0);

    expect(requestBodies(fetchMock)).toMatchObject([
      { operationId: `commit:${commitShas[0]}`, title: "oldest commit" },
      { operationId: `commit:${commitShas[1]}`, title: "middle commit" },
      { operationId: `commit:${commitShas[2]}`, title: "newest commit" },
    ]);
    await expect(markerSha()).resolves.toBe(commitShas[2]);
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

      await expect(logSessionCommand(parseOptions(["--quiet"]))).resolves.toBe(
        0,
      );

      expect(requestBodies(fetchMock)).toEqual([
        expect.objectContaining({
          operationId: `commit:${head}`,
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
