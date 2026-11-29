import { describe, expect, it } from "vitest";
import {
  defaultHostedBaseUrl,
  hash,
  loginBaseUrl,
  resolveRemotePath,
  stateProjectId,
} from "./cliWorkspace";

describe("CLI workspace state helpers", () => {
  it("uses stable local hashes", () => {
    expect(hash("Buffalo Projects")).toBe(hash("Buffalo Projects"));
    expect(hash("Buffalo Projects")).not.toBe(hash("buffalo projects"));
  });

  it("resolves hosted login targets while preserving local sync paths", () => {
    const emptyOptions = {
      json: false,
      force: false,
      push: false,
      dryRun: false,
      yes: false,
      save: false,
      markdown: false,
      daysSet: false,
      global: false,
      git: false,
      quiet: false,
    };

    expect(loginBaseUrl(emptyOptions, {})).toBe(defaultHostedBaseUrl);
    expect(
      loginBaseUrl({ ...emptyOptions, remote: "https://example.test" }, {}),
    ).toBe("https://example.test");
    expect(
      resolveRemotePath(emptyOptions, {
        projectId: "project-1",
        syncState: "local-only",
        lastPushedHash: null,
        lastPulledHash: null,
        localHash: "local",
        remotePath: ".buffalo/remote.project.md",
        remoteHash: null,
      }),
    ).toContain(".buffalo/remote.project.md");
  });

  it("falls back to a local project identity when state is absent", () => {
    expect(stateProjectId(null)).toBe("local-project");
    expect(
      stateProjectId({
        projectId: "project-1",
        syncState: "synced",
        lastPushedHash: null,
        lastPulledHash: null,
        localHash: "local",
        remotePath: "remote.md",
        remoteHash: null,
      }),
    ).toBe("project-1");
  });
});

describe("shared CLI session updates", () => {
  it("preserves both writers' fields under concurrent updates", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { vi } = await import("vitest");
    const { readCliSession, updateCliSession } =
      await import("./cliSession.js");
    const directory = await mkdtemp(join(tmpdir(), "buffalo-session-"));
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(directory);
    try {
      await Promise.all([
        updateCliSession((current) => ({ ...current, sessionId: "session-1" })),
        updateCliSession((current) => ({
          ...current,
          lastSha: "commit-1",
          branch: "main",
        })),
      ]);
      expect(await readCliSession()).toEqual({
        sessionId: "session-1",
        lastSha: "commit-1",
        branch: "main",
      });
    } finally {
      cwd.mockRestore();
      await rm(directory, { recursive: true, force: true });
    }
  });
});
