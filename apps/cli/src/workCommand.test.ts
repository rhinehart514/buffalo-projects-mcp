import { repoFromRemote } from "@buffalo/scanner";
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import process from "node:process";
import { beforeAll, describe, expect, it } from "vitest";

import { agentCommand, findCheckouts, prUrlIn } from "./workCommand";

describe("repoFromRemote", () => {
  it("reads ssh and https GitHub remotes the same way", () => {
    expect(
      repoFromRemote("git@github.com:Rhinehart514/RodentRadar.git\n"),
    ).toBe("rhinehart514/rodentradar");
    expect(repoFromRemote("https://github.com/noahowsh/puckapi")).toBe(
      "noahowsh/puckapi",
    );
    expect(repoFromRemote("https://gitlab.com/a/b.git")).toBeNull();
  });
});

describe("findCheckouts", () => {
  // A git hook (pre-push from a worktree) exports GIT_DIR and friends; left in
  // place they point these temp repositories at the repo being pushed.
  beforeAll(() => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("GIT_")) delete process.env[key];
    }
  });

  it("finds a checkout two levels down by its origin remote", async () => {
    const root = await mkdtemp(join(tmpdir(), "bp-work-"));
    const repo = join(root, "clients", "app");
    await mkdir(repo, { recursive: true });
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", [
      "-C",
      repo,
      "remote",
      "add",
      "origin",
      "git@github.com:me/App.git",
    ]);
    const found = await findCheckouts([root]);
    expect(found.get("me/app")).toBe(repo);
  });
});

describe("agentCommand", () => {
  it("runs Claude Code without a shell by default", () => {
    expect(agentCommand(undefined, "do it")).toEqual({
      command: "claude",
      args: ["-p", "do it", "--permission-mode", "acceptEdits"],
      shell: false,
    });
  });

  it("never puts the prompt text into a custom shell command", () => {
    const plan = agentCommand("codex exec {prompt}", "$(rm -rf ~)");
    expect(plan.command).toBe('codex exec "$BUFFALO_HANDOFF_PROMPT"');
    expect(plan.command).not.toContain("rm -rf");
  });
});

describe("prUrlIn", () => {
  it("finds the draft PR the agent opened", () => {
    expect(
      prUrlIn("Opened https://github.com/me/app/pull/42 as a draft."),
    ).toBe("https://github.com/me/app/pull/42");
    expect(prUrlIn("no pr")).toBeUndefined();
  });
});
