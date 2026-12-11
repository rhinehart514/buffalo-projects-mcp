import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { discoverProjectRoots, readGit } from "./localGit";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function layout(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "buffalo-local-git-"));
  temporaryRoots.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

describe("discoverProjectRoots", () => {
  it("returns the start dir itself when it is a project", () => {
    const root = layout({ "package.json": "{}\n" });

    expect(discoverProjectRoots(root)).toEqual([root]);
  });

  it("finds marked projects in a container and ignores unmarked folders", () => {
    const root = layout({
      "alpha/package.json": "{}\n",
      "beta/pyproject.toml": "[project]\nname = 'beta'\n",
      // A home-style folder with stray source but no marker is not a project.
      "Downloads/random-snippet.ts": "export const junk = 1;\n",
    });

    expect(discoverProjectRoots(root).sort()).toEqual(
      [join(root, "alpha"), join(root, "beta")].sort(),
    );
  });

  it("takes a marked project whole and skips hidden and system folders", () => {
    const root = layout({
      "app/package.json": "{}\n",
      "app/packages/web/package.json": "{}\n",
      ".hidden-project/package.json": "{}\n",
      "Library/Caches/app/package.json": "{}\n",
    });

    expect(discoverProjectRoots(root)).toEqual([join(root, "app")]);
  });

  it("stays inside its bounds", () => {
    const root = layout({
      "projects/one/package.json": "{}\n",
      "projects/two/package.json": "{}\n",
      "projects/deep/three/package.json": "{}\n",
    });

    expect(discoverProjectRoots(root, { maxRoots: 1 })).toEqual([
      join(root, "projects", "one"),
    ]);
    expect(discoverProjectRoots(root, { maxDepth: 2 })).toEqual([
      join(root, "projects", "one"),
      join(root, "projects", "two"),
    ]);
  });
});

describe("readGit", () => {
  it("reads the requested folder even when a git hook exported GIT_DIR", async () => {
    const root = layout({ "README.md": "# Not a repo\n" });
    const previousGitDir = process.env["GIT_DIR"];
    process.env["GIT_DIR"] = execFileSync(
      "git",
      ["rev-parse", "--absolute-git-dir"],
      { encoding: "utf8" },
    ).trim();
    try {
      expect(await readGit(root, 7)).toEqual({ isRepo: false, commits: [] });
    } finally {
      if (previousGitDir === undefined) {
        delete process.env["GIT_DIR"];
      } else {
        process.env["GIT_DIR"] = previousGitDir;
      }
    }
  });
});
