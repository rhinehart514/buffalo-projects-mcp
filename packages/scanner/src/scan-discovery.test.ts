import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  discoverProjectRoots,
  normalizeHostUrl,
  scanProjects,
  sourceKeyForRoot,
} from "./index";
import { describe, expect, it } from "vitest";

/** Project discovery requires a root marker so home folders with stray source stay out. */

async function layout(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "scan-discovery-"));
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    await mkdir(join(p, ".."), { recursive: true });
    await writeFile(p, body, "utf8");
  }
  return root;
}

describe("discoverProjectRoots", () => {
  it("returns the start dir itself when it is a project", async () => {
    const root = await layout({
      "package.json": JSON.stringify({ name: "solo" }),
      "index.ts": "export const x = 1;\n",
    });

    expect(discoverProjectRoots(root)).toEqual([root]);
  });

  it("finds marked projects inside a container and ignores unmarked folders", async () => {
    const root = await layout({
      "alpha/package.json": JSON.stringify({ name: "alpha" }),
      "alpha/index.ts": "export const a = 1;\n",
      "beta/pyproject.toml": "[project]\nname = 'beta'\n",
      "beta/main.py": "print('beta')\n",
      // A home-style folder with stray source but no marker — NOT a project.
      "Downloads/random-snippet.ts": "export const junk = 1;\n",
      "Downloads/notes.ts": "export const more = 2;\n",
    });

    const roots = discoverProjectRoots(root).sort();
    expect(roots).toEqual([join(root, "alpha"), join(root, "beta")].sort());
    expect(roots).not.toContain(join(root, "Downloads"));
  });

  it("does not descend into system/home folders that never hold projects", async () => {
    const root = await layout({
      "real/package.json": JSON.stringify({ name: "real" }),
      "real/index.ts": "export const a = 1;\n",
      // Even a marked project under Library/ is skipped — that tree is noise.
      "Library/Caches/app/package.json": JSON.stringify({ name: "cache" }),
    });

    const roots = discoverProjectRoots(root);
    expect(roots).toEqual([join(root, "real")]);
  });

  it("stops at the project boundary and does not split a repo's subfolders", async () => {
    const root = await layout({
      "app/package.json": JSON.stringify({
        name: "mono",
        workspaces: ["packages/*"],
      }),
      "app/packages/web/package.json": JSON.stringify({ name: "web" }),
      "app/packages/web/index.ts": "export const a = 1;\n",
    });

    // `app` is marked, so discovery takes it whole — the inner packages/web is
    // the per-repo scanner's concern, not a separate discovered root.
    expect(discoverProjectRoots(root)).toEqual([join(root, "app")]);
  });
});

describe("scanProjects", () => {
  it("scans a single repo exactly like the per-folder scanner (collapses surfaces)", async () => {
    const root = await layout({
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

    const result = await scanProjects({ cwd: root });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.groupingKind).toBe("repo-root");
  });

  it("detects each real project in a container, not the container's loose folders", async () => {
    const root = await layout({
      "alpha/package.json": JSON.stringify({ name: "alpha" }),
      "alpha/README.md": "# Alpha\n\nAlpha is a scheduling tool for clinics.\n",
      "alpha/index.ts": "export const a = 1;\n",
      "beta/package.json": JSON.stringify({ name: "beta" }),
      "beta/README.md": "# Beta\n\nBeta is a budgeting app for freelancers.\n",
      "beta/index.ts": "export const b = 2;\n",
      // Home-style noise: stray source, no manifest — must never be a project.
      "Documents/draft.ts": "export const d = 1;\n",
      "Downloads/grab.ts": "export const g = 2;\n",
    });

    const result = await scanProjects({ cwd: root });
    // Each folder is scanned as its own repo, so the title is the humanized
    // folder name. Two real projects, and neither home folder.
    const titles = result.candidates.map((c) => c.title).sort();
    expect(titles).toEqual(["Alpha", "Beta"]);
    expect(titles).not.toContain("Documents");
    expect(titles).not.toContain("Downloads");
  });
});

describe("discovery identity", () => {
  it("normalizes GitHub URL forms to stable evidence keys", () => {
    expect(normalizeHostUrl("git+git@github.com:Example/Repo.git")).toBe(
      "https://github.com/example/repo",
    );
    expect(normalizeHostUrl("HTTPS://github.com/Example/Repo///")).toBe(
      "https://github.com/example/repo",
    );
    expect(normalizeHostUrl("https://example.com/Path/")).toBe(
      "https://example.com/path",
    );
  });

  it("keeps persisted root keys stable without disclosing local paths", () => {
    expect(sourceKeyForRoot("/Users/example/Projects/app")).toBe(
      "root:5f941a7df6d9",
    );
    expect(sourceKeyForRoot("/Users/example/Projects/other")).not.toBe(
      sourceKeyForRoot("/Users/example/Projects/app"),
    );
  });
});
