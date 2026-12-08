import { describe, expect, it } from "vitest";
import {
  defaultHostedBaseUrl,
  hash,
  loginBaseUrl,
  projectIdFor,
} from "./cliWorkspace";

describe("CLI workspace state helpers", () => {
  it("uses stable local hashes", () => {
    expect(hash("Buffalo Projects")).toBe(hash("Buffalo Projects"));
    expect(hash("Buffalo Projects")).not.toBe(hash("buffalo projects"));
  });

  it("resolves hosted login targets", () => {
    const emptyOptions = {
      json: false,
      force: false,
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
  });

  it("takes the project from --project before .buffalo/state.json", async () => {
    expect(
      await projectIdFor({
        json: false,
        force: false,
        dryRun: false,
        yes: false,
        save: false,
        markdown: false,
        daysSet: false,
        global: false,
        git: false,
        quiet: false,
        project: "p1",
      }),
    ).toBe("p1");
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
