import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverProjectRoots, scanCodebase, scanProjects } from "./scan";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "buffalo-scanner-"));
  temporaryRoots.push(root);
  return root;
}

function writeJson<T>(path: string, value: T): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

// A git hook (pre-push runs these tests) exports GIT_DIR and friends, which
// would point the scanner and these throwaway repos at the repo being pushed.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("GIT_")) {
    Reflect.deleteProperty(process.env, key);
  }
}

function git(root: string, args: string[]): void {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

describe("project discovery", () => {
  it("discovers marked child projects but does not descend into their internals", () => {
    const root = makeRoot();
    mkdirSync(join(root, "one", "nested"), { recursive: true });
    mkdirSync(join(root, "two"), { recursive: true });
    writeFileSync(join(root, "one", "package.json"), "{}\n");
    writeFileSync(join(root, "one", "nested", "package.json"), "{}\n");
    writeFileSync(join(root, "two", "README.md"), "# Two\n");

    expect(discoverProjectRoots(root)).toEqual([
      join(root, "one"),
      join(root, "two"),
    ]);
  });

  it("bounds discovery and ignores hidden or system directories", () => {
    const root = makeRoot();
    mkdirSync(join(root, ".hidden-project"), { recursive: true });
    mkdirSync(join(root, "Library", "ignored-project"), { recursive: true });
    mkdirSync(join(root, "projects", "one"), { recursive: true });
    mkdirSync(join(root, "projects", "two"), { recursive: true });
    mkdirSync(join(root, "projects", "deep", "three"), { recursive: true });
    for (const name of ["one", "two"]) {
      writeJson(join(root, "projects", name, "package.json"), {});
    }
    writeJson(join(root, "projects", "deep", "three", "package.json"), {});

    expect(discoverProjectRoots(root, { maxRoots: 1 })).toEqual([
      join(root, "projects", "one"),
    ]);
    expect(discoverProjectRoots(root, { maxDepth: 2 })).toEqual([
      join(root, "projects", "one"),
      join(root, "projects", "two"),
    ]);
  });

  it("extracts safe metadata while excluding generated and secret files", async () => {
    const root = makeRoot();
    writeJson(join(root, "package.json"), {
      name: "@acme/signal-lantern",
      description: "A useful project description from the package manifest.",
      homepage: "https://signal.example.com",
      repository: { url: "git+https://github.com/acme/signal-lantern.git" },
      scripts: {
        dev: "vite",
        build: "vite build",
        test: "vitest",
        lint: "eslint .",
        ignored: "echo ignored",
      },
      dependencies: { react: "^19.0.0", zod: "^4.0.0" },
    });
    writeText(
      join(root, "README.md"),
      [
        "# [**Signal Lantern**](https://signal.example.com)",
        "",
        "A clear local workflow for turning scattered notes into useful evidence.",
        "",
        "[![Build](https://img.example.com/build.svg)](https://ci.example.com)",
        "",
        "```ts",
        "const secret = 'not prose';",
        "```",
        "",
        "Read more at https://docs.example.com/guide.",
        "",
      ].join("\n"),
    );
    writeText(join(root, "src", "index.ts"), "export const signal = true;\n");
    writeText(join(root, "src", "helper.py"), "print('signal')\n");
    writeText(join(root, "dist", "index.js"), "generated();\n");
    writeText(join(root, ".env.local"), "SECRET=do-not-read\n");
    writeText(join(root, "id_rsa"), "private-key\n");

    const result = await scanCodebase({
      cwd: root,
      now: new Date("2026-08-25T12:00:00.000Z"),
    });
    const candidate = result.candidates[0];

    expect(result.isGitRepo).toBe(false);
    expect(candidate).toMatchObject({
      title: "Signal Lantern",
      summary: "A useful project description from the package manifest.",
      githubRepoUrl: "https://github.com/acme/signal-lantern",
      languages: expect.arrayContaining(["TypeScript", "Python"]),
      skills: expect.arrayContaining(["TypeScript", "Python", "React", "Zod"]),
      evidenceUrls: expect.arrayContaining([
        "https://signal.example.com",
        "https://ci.example.com",
        "https://docs.example.com/guide.",
      ]),
      localSignals: {
        manifests: ["package.json"],
        scripts: ["dev", "build", "test", "lint"],
        sourceFileCount: 2,
        readmeSummary: "[**Signal Lantern**](https://signal.example.com)",
      },
    });
    expect(candidate?.localSignals?.readmeExcerpt).toContain(
      "Read more at https://docs.example.com/guide.",
    );
    expect(candidate?.localSignals?.readmeExcerpt).not.toContain("not prose");
    expect(candidate?.sourcePaths).toEqual(["."]);
  });

  it("collapses implementation workspaces into one product and aggregates signals", async () => {
    const root = makeRoot();
    writeJson(join(root, "package.json"), {
      name: "@acme/platform",
      description: "A platform for local builders and their projects.",
      workspaces: ["apps/*"],
      scripts: { build: "pnpm -r build" },
    });
    writeText(
      join(root, "README.md"),
      "# Acme Platform\n\nA platform for local builders and their projects.\n",
    );
    writeJson(join(root, "apps", "web", "package.json"), {
      name: "web",
      dependencies: { next: "^15.0.0" },
      scripts: { dev: "next dev" },
    });
    writeJson(join(root, "apps", "api", "package.json"), {
      name: "api",
      dependencies: { express: "^5.0.0" },
      scripts: { test: "vitest" },
    });
    writeText(join(root, "apps", "web", "app.tsx"), "export default null;\n");
    writeText(
      join(root, "apps", "api", "server.ts"),
      "export const api = true;\n",
    );

    const result = await scanCodebase({
      cwd: root,
      now: new Date("2026-08-25"),
    });

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      groupingKind: "repo-root",
      title: "Acme Platform",
      skills: expect.arrayContaining(["TypeScript", "Next.js", "Express"]),
      localSignals: {
        manifests: expect.arrayContaining([
          "package.json",
          "apps/web/package.json",
          "apps/api/package.json",
        ]),
        scripts: expect.arrayContaining(["build", "dev", "test"]),
        sourceFileCount: 2,
      },
    });
    expect(result.skipped).toContainEqual({
      reason: "components-grouped-into-project",
      count: 2,
    });
  });

  it("keeps workspace projects separate when the repository has no product identity", async () => {
    const root = makeRoot();
    writeJson(join(root, "package.json"), {
      name: "workspace",
      workspaces: ["packages/*"],
    });
    for (const name of ["alpha", "beta"]) {
      writeJson(join(root, "packages", name, "package.json"), {
        name,
      });
      writeText(
        join(root, "packages", name, "index.ts"),
        `export const ${name} = true;\n`,
      );
    }

    const result = await scanCodebase({
      cwd: root,
      now: new Date("2026-08-25"),
    });

    expect(result.candidates.map((candidate) => candidate.title)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(result.skipped).toEqual([]);
  });

  it("keeps app roots in one repository distinct and scopes their git history", async () => {
    const root = makeRoot();
    git(root, ["init", "--quiet"]);
    git(root, ["config", "user.name", "Scanner Test"]);
    git(root, ["config", "user.email", "scanner@example.com"]);
    git(root, ["remote", "add", "origin", "https://github.com/acme/mono.git"]);
    for (const [path, name] of [
      ["apps/web", "web"],
      ["apps/admin", "admin"],
    ]) {
      writeJson(join(root, path, "package.json"), { name });
      writeText(join(root, path, "index.ts"), "export const app = true;\n");
    }
    git(root, ["add", "."]);
    git(root, ["commit", "--quiet", "-m", "Add web and admin apps"]);
    const result = await scanProjects({
      cwd: join(root, "apps"),
      now: new Date(),
    });

    expect(result.candidates.map((candidate) => candidate.key)).toEqual(
      expect.arrayContaining([
        "repo:https://github.com/acme/mono:apps/admin:.",
        "repo:https://github.com/acme/mono:apps/web:.",
      ]),
    );
    expect(result.candidates).toHaveLength(2);
    expect(
      result.candidates.every(
        (candidate) => candidate.recency.commitCount === 1,
      ),
    ).toBe(true);
  });

  it("groups loose role-named folders and preserves never-list, dedupe, and cap decisions", async () => {
    const root = makeRoot();
    for (const [name, repository] of [
      ["web", "https://github.com/acme/web.git"],
      ["api", "https://github.com/acme/api.git"],
    ] as const) {
      writeJson(join(root, name, "package.json"), {
        name,
        repository,
      });
      writeText(join(root, name, "index.ts"), "export const ready = true;\n");
    }

    const grouped = await scanCodebase({
      cwd: root,
      now: new Date("2026-08-25"),
    });
    expect(grouped.candidates).toHaveLength(1);
    expect(grouped.candidates[0]?.groupingKind).toBe("repo-root");
    expect(grouped.skipped).toContainEqual({
      reason: "components-grouped-into-project",
      count: 2,
    });

    const separateRoot = makeRoot();
    for (const name of ["alpha", "beta", "gamma"]) {
      writeJson(join(separateRoot, name, "package.json"), {
        name,
        repository: `https://github.com/acme/${name}.git`,
      });
    }
    const separate = await scanCodebase({
      cwd: separateRoot,
      now: new Date("2026-08-25"),
      ignoreKeys: [`path:${separateRoot}:.:beta`],
      existingTitles: ["Alpha"],
      existingRepoUrls: ["git@github.com:acme/gamma.git"],
      maxCandidates: 2,
    });

    expect(
      separate.candidates.map((candidate) => candidate.title).sort(),
    ).toEqual(["Alpha", "Gamma"]);
    expect(
      separate.candidates.find((candidate) => candidate.title === "Alpha")
        ?.dedupe,
    ).toEqual({
      matchedExisting: true,
      reason: "title",
    });
    expect(
      separate.candidates.find((candidate) => candidate.title === "Gamma")
        ?.dedupe,
    ).toEqual({
      matchedExisting: true,
      reason: "repo-url",
    });
    expect(separate.skipped).toEqual([{ reason: "never-list", count: 1 }]);
  });

  it("reads recent meaningful git work and normalizes a GitHub remote", async () => {
    const root = makeRoot();
    writeJson(join(root, "package.json"), { name: "scanner" });
    writeText(join(root, "src", "index.ts"), "export const version = 1;\n");
    git(root, ["init", "--quiet"]);
    git(root, ["config", "user.name", "Scanner Test"]);
    git(root, ["config", "user.email", "scanner@example.com"]);
    git(root, ["remote", "add", "origin", "git@github.com:acme/scanner.git"]);
    git(root, ["add", "."]);
    git(root, ["commit", "--quiet", "-m", "Initial commit"]);
    writeText(join(root, "src", "index.ts"), "export const version = 2;\n");
    git(root, ["add", "."]);
    git(root, ["commit", "--quiet", "-m", "Add durable evidence summary"]);
    writeJson(join(root, "package.json"), {
      name: "scanner",
      description: "Updated scanner metadata.",
    });
    git(root, ["add", "."]);
    git(root, ["commit", "--quiet", "-m", "chore: refresh package metadata"]);

    const result = await scanCodebase({
      cwd: root,
      now: new Date(),
      sinceDays: 365,
    });
    const candidate = result.candidates[0];

    expect(result.isGitRepo).toBe(true);
    expect(candidate?.githubRepoUrl).toBe("https://github.com/acme/scanner");
    expect(candidate?.recency.commitCount).toBe(3);
    expect(candidate?.recentWork).toContain("Add durable evidence summary");
    expect(candidate?.recentWork).not.toContain(
      "chore: refresh package metadata",
    );
  });

  it("scans a container of project roots and caps the merged result", async () => {
    const root = makeRoot();
    for (const name of ["one", "two"]) {
      writeJson(join(root, name, "package.json"), { name });
      writeText(join(root, name, "README.md"), `# ${name}\n\nA project.\n`);
    }

    const result = await scanProjects({
      cwd: root,
      now: new Date("2026-08-25T12:00:00.000Z"),
      maxCandidates: 1,
    });

    expect(result.cwd).toBe(root);
    expect(result.scannedAt).toBe("2026-08-25T12:00:00.000Z");
    expect(result.isGitRepo).toBe(false);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.title).toMatch(/^(one|two)$/);
    expect(result.skipped).toContainEqual({ reason: "over-cap", count: 1 });
  });
});
