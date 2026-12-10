import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseOptions } from "./cliOptions";
import { usage } from "./cliOutput";
import {
  descriptionHash,
  discoverAgentSkills,
  parseSkillFrontmatter,
  recordSkills,
  skillsCommand,
} from "./skillsCommand";

describe("parseSkillFrontmatter", () => {
  it("reads name and description and ignores everything else", () => {
    expect(
      parseSkillFrontmatter(
        "---\nname: taste\ndescription: Jacob's design taste. Load first.\nallowed-tools: Bash\n---\n\n# Body\nSECRET",
      ),
    ).toEqual({
      name: "taste",
      description: "Jacob's design taste. Load first.",
      posts: [],
    });
  });

  it("folds block descriptions and quoted values", () => {
    const parsed = parseSkillFrontmatter(
      '---\nname: "seo"\ndescription: >\n  Audits a site.\n  Posts a result.\n---\n',
    );
    expect(parsed?.name).toBe("seo");
    expect(parsed?.description).toBe("Audits a site. Posts a result.");
  });

  it("reads declared result keys as an inline or a block list, dropping bad ones", () => {
    expect(
      parseSkillFrontmatter("---\nname: a\nposts: [seo, A11y, 9bad]\n---\n")
        ?.posts,
    ).toEqual(["seo", "a11y"]);
    expect(
      parseSkillFrontmatter("---\nname: a\nposts:\n  - seo\n  - uptime\n---\n")
        ?.posts,
    ).toEqual(["seo", "uptime"]);
  });

  it("has nothing for a file without frontmatter or a name", () => {
    expect(parseSkillFrontmatter("# just text")).toBeNull();
    expect(parseSkillFrontmatter("---\ndescription: x\n---\n")).toBeNull();
  });

  it("keeps a long description to one line of 240", () => {
    const parsed = parseSkillFrontmatter(
      `---\nname: a\ndescription: ${"word ".repeat(100)}\n---\n`,
    );
    expect(parsed?.description.length).toBeLessThanOrEqual(240);
    expect(parsed?.description.endsWith("…")).toBe(true);
  });
});

it("hashes a description the same way every time", () => {
  expect(descriptionHash("a")).toBe(descriptionHash(" a "));
  expect(descriptionHash("a")).toMatch(/^[0-9a-f]{12}$/);
  expect(descriptionHash("a")).not.toBe(descriptionHash("b"));
});

describe.sequential("discoverAgentSkills", () => {
  let root = "";
  let savedGitEnv: Array<[string, string | undefined]> = [];

  async function skill(base: string, name: string, extra = "") {
    await mkdir(join(base, name), { recursive: true });
    await writeFile(
      join(base, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Does ${name}.\n${extra}---\n\nPrivate body for ${name}.\n`,
    );
  }

  beforeEach(async () => {
    // A git hook (pre-push) exports GIT_DIR and friends; left in place they
    // point these temp repositories at the repository being pushed.
    savedGitEnv = Object.keys(process.env)
      .filter((key) => key.startsWith("GIT_"))
      .map((key) => [key, process.env[key]]);
    for (const [key] of savedGitEnv) delete process.env[key];
    root = await mkdtemp(join(tmpdir(), "bp-skills-"));
  });
  afterEach(async () => {
    for (const [key, value] of savedGitEnv) {
      if (value !== undefined) process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });

  it("finds personal skills, the first folder winning a name, and this repository's own", async () => {
    const home = join(root, "home");
    await skill(join(home, ".claude", "skills"), "taste");
    await skill(join(home, ".claude", "skills"), "seo", "posts: [seo]\n");
    await skill(join(home, ".agents", "skills"), "taste");
    await skill(join(home, ".agents", "skills"), "deploy");
    const repo = join(root, "app");
    await skill(join(repo, ".claude", "skills"), "release");
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", [
      "-C",
      repo,
      "remote",
      "add",
      "origin",
      "git@github.com:Me/App.git",
    ]);

    const found = await discoverAgentSkills({ home, cwd: repo });

    expect(found.map((part) => part.source)).toEqual([
      "personal",
      "repo:me/app",
    ]);
    expect(found[0]?.skills.map((s) => s.name)).toEqual([
      "deploy",
      "seo",
      "taste",
    ]);
    expect(found[0]?.skills.find((s) => s.name === "seo")?.posts).toEqual([
      "seo",
    ]);
    expect(found[1]?.skills.map((s) => s.name)).toEqual(["release"]);
    // Nothing of the body travels.
    expect(JSON.stringify(found)).not.toContain("Private body");
  });

  it("reads --dir as a skills folder, or as a repository root", async () => {
    await skill(join(root, "mine"), "only-one");
    const folder = await discoverAgentSkills({
      home: root,
      cwd: root,
      dir: "mine",
    });
    expect(folder).toMatchObject([
      { source: "personal", skills: [{ name: "only-one" }] },
    ]);
  });
});

describe("buffalo skills", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("--dry-run lists what would go and sends nothing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const code = await skillsCommand(
      "sync",
      ["skills", "sync", "--dry-run", "--json", "--dir", "/nonexistent-bp-dir"],
      parseOptions(["--dry-run", "--json"]),
    );
    expect(code).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('"dryRun": true'),
    );
  });

  it("is in the help text", () => {
    expect(usage()).toContain(
      "buffalo skills sync [--dir <path>] [--dry-run] [--json]",
    );
    expect(usage()).toContain("buffalo skills list");
  });
});

describe("buffalo skills sync with an agent's key", () => {
  let root = "";
  beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    root = await mkdtemp(join(tmpdir(), "bp-agent-skills-"));
    await mkdir(join(root, "seo"), { recursive: true });
    await writeFile(
      join(root, "seo", "SKILL.md"),
      "---\nname: seo\ndescription: Audits a site.\nposts: [seo]\n---\n\nSecret steps.\n",
    );
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  });

  it("puts the skills on the record, once, without their instructions", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    const sent: { path: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        sent.push({
          path: new URL(request.url).pathname,
          body: await request.text(),
        });
        return Response.json({ synced: 1 });
      }),
    );
    const code = await skillsCommand(
      "sync",
      ["skills", "sync", "--json", "--dir", root],
      parseOptions(["--json"]),
    );
    expect(code).toBe(0);
    expect(sent.map((call) => call.path)).toEqual([
      "/api/agent-keys/self/skills",
    ]);
    expect(sent[0]?.body).toContain('"name":"seo"');
    expect(sent[0]?.body).not.toContain("Secret steps");
  });

  it("refuses a person's token in plain words and sends nothing", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "a-person-session-token");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(
      skillsCommand(
        "sync",
        ["skills", "sync", "--json", "--dir", root],
        parseOptions(["--json"]),
      ),
    ).rejects.toThrow("Syncing agent skills needs an agent key.");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("lists each agent's reported skills from the crew", async () => {
    vi.stubEnv("BUFFALO_TOKEN", "bpk_koda01.secretsecretsecretsecret");
    const paths: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        paths.push(new URL(new Request(input, init).url).pathname);
        return Response.json({
          people: [],
          groups: [],
          agents: [
            {
              holderId: "u1",
              label: "Koda",
              lastUsedAt: null,
              queued: 0,
              skills: [{ name: "seo", description: "Audits a site." }],
            },
            {
              holderId: "u1",
              label: "Quiet",
              lastUsedAt: null,
              queued: 0,
              skills: [],
            },
          ],
        });
      }),
    );
    const code = await skillsCommand(
      "list",
      ["skills", "list", "--json"],
      parseOptions(["--json"]),
    );
    expect(code).toBe(0);
    expect(paths).toEqual(["/api/projects/crew"]);
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('"label": "Koda"'),
    );
    expect(console.log).not.toHaveBeenCalledWith(
      expect.stringContaining('"label": "Quiet"'),
    );
  });

  it("keeps the first skill of a name across sources", () => {
    const skill = (name: string, description: string) => ({
      name,
      description,
      hash: descriptionHash(description),
      posts: [],
    });
    expect(
      recordSkills([
        { source: "personal", skills: [skill("seo", "mine")] },
        {
          source: "repo:me/app",
          skills: [skill("seo", "repo"), skill("deploy", "d")],
        },
      ]).map((s) => `${s.name}:${s.description}`),
    ).toEqual(["seo:mine", "deploy:d"]);
  });
});
