import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { scanCodebase } from "./index";
import { describe, expect, it } from "vitest";

/** Product surfaces group together; independent efforts in a container remain separate. */

async function fixture(layout: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "scan-grouping-"));
  for (const [rel, body] of Object.entries(layout)) {
    const p = join(root, rel);
    await mkdir(join(p, ".."), { recursive: true });
    await writeFile(p, body, "utf8");
  }
  return scanCodebase({ cwd: root });
}

describe("scanCodebase grouping", () => {
  it("collapses a non-private monorepo (apps/* + packages/*) into one project", async () => {
    const result = await fixture({
      "package.json": JSON.stringify({
        name: "acme",
        workspaces: ["apps/*", "packages/*"],
      }),
      "README.md":
        "# Acme\n\nAcme is a delightful widget platform for teams.\n",
      "apps/web/package.json": JSON.stringify({ name: "@acme/web" }),
      "apps/web/index.ts": "export const x = 1;\n",
      "packages/schema/package.json": JSON.stringify({ name: "@acme/schema" }),
      "packages/schema/index.ts": "export const y = 2;\n",
    });

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.groupingKind).toBe("repo-root");
    // The one project is the repo, not a child surface like "Web".
    expect(result.candidates[0]?.title).not.toBe("Web");
  });

  it("groups loose top-level web/ + server/ folders (no formal workspace) into one project", async () => {
    const result = await fixture({
      "package.json": JSON.stringify({ name: "beta" }),
      "README.md":
        "# Beta\n\nBeta is a real-time chat product for small teams.\n",
      "web/package.json": JSON.stringify({ name: "beta-web" }),
      "web/index.ts": "export const a = 1;\n",
      "server/package.json": JSON.stringify({ name: "beta-server" }),
      "server/main.ts": "export const b = 2;\n",
    });

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.groupingKind).toBe("repo-root");
  });

  it("does NOT merge a container repo of independent efforts", async () => {
    const result = await fixture({
      "package.json": JSON.stringify({
        name: "playground",
        workspaces: ["projects/*"],
      }),
      "projects/todo-app/package.json": JSON.stringify({ name: "todo-app" }),
      "projects/todo-app/index.ts": "export const a = 1;\n",
      "projects/weather-cli/package.json": JSON.stringify({
        name: "weather-cli",
      }),
      "projects/weather-cli/index.ts": "export const b = 2;\n",
    });

    expect(result.candidates).toHaveLength(2);
    // Titles are humanized package names (no README H1 in these subfolders), so
    // a builder's page reads "Todo App", not the raw "todo-app" slug.
    expect(result.candidates.map((c) => c.title).sort()).toEqual([
      "Todo App",
      "Weather Cli",
    ]);
  });

  it("does not split a single repo's loose source folders into separate projects", async () => {
    // A repo with a root manifest but loose internal folders (src/, tests/,
    // scripts/) is ONE project — those folders are its source, not five
    // projects. The bare source-count heuristic must not fire under a real root.
    const result = await fixture({
      "package.json": JSON.stringify({ name: "autoresearch" }),
      "README.md":
        "# Autoresearch\n\nAutoresearch is a hill-climbing optimizer harness.\n",
      "src/index.ts": "export const a = 1;\n",
      "src/run.ts": "export const b = 2;\n",
      "tests/a.test.ts": "export const c = 3;\n",
      "scripts/build.ts": "export const d = 4;\n",
      "benchmarks/bench.ts": "export const e = 5;\n",
    });

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.groupingKind).toBe("repo-root");
    expect(result.candidates.map((c) => c.title)).not.toContain("Src");
  });

  it("qualifies a lone role-named surface with the product name", async () => {
    const result = await fixture({
      "package.json": JSON.stringify({ name: "gamma" }),
      "README.md": "# Gamma\n\nGamma ships landing pages fast for founders.\n",
      "web/package.json": JSON.stringify({ name: "web" }),
      "web/index.ts": "export const a = 1;\n",
    });

    const title = result.candidates[0]?.title ?? "";
    expect(title).not.toBe("Web");
    expect(title).toContain("Gamma");
  });

  it("still collapses a private monorepo (regression for the prior heuristic)", async () => {
    const result = await fixture({
      "package.json": JSON.stringify({
        name: "delta-monorepo",
        private: true,
        workspaces: ["apps/*", "packages/*"],
      }),
      "README.md":
        "# Delta\n\nDelta is the execution layer for delivery teams.\n",
      "apps/web/package.json": JSON.stringify({ name: "@delta/web" }),
      "apps/web/index.ts": "export const a = 1;\n",
      "packages/schema/package.json": JSON.stringify({ name: "@delta/schema" }),
      "packages/schema/index.ts": "export const b = 2;\n",
    });

    expect(result.candidates).toHaveLength(1);
  });

  it("honors the requested cwd when invoked from a git hook", async () => {
    const previousGitDir = process.env.GIT_DIR;
    process.env.GIT_DIR = execFileSync(
      "git",
      ["rev-parse", "--absolute-git-dir"],
      { encoding: "utf8" },
    ).trim();

    try {
      const result = await fixture({
        "package.json": JSON.stringify({ name: "hook-safe" }),
        "README.md":
          "# Hook Safe\n\nHook Safe scans the requested project from automation.\n",
        "index.ts": "export const safe = true;\n",
      });

      expect(result.isGitRepo).toBe(false);
      expect(result.candidates[0]?.title).toBe("Hook Safe");
      expect(result.candidates[0]?.githubRepoUrl).toBeUndefined();
    } finally {
      if (previousGitDir === undefined) {
        delete process.env.GIT_DIR;
      } else {
        process.env.GIT_DIR = previousGitDir;
      }
    }
  });
});
