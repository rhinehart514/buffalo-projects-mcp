// `buffalo skills`: tell your team what your agents can do.
//
//   buffalo skills sync [--dir <path>] [--dry-run] [--json]
//   buffalo skills list [--json]
//
// Reads only the name, description and (optionally) `posts: [seo, a11y]` from
// each SKILL.md frontmatter, in ~/.claude/skills, ~/.agents/skills and this
// repository's .claude/skills. The instructions below the frontmatter are never
// read, so never sent. Each source's list replaces the one before it.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { createAuthenticatedFetch } from "@buffalo/project-client";
import { repoFromRemote } from "@buffalo/scanner";
import {
  agentSkillsResponseSchema,
  type AgentSkill,
  type AgentSkillSource,
} from "@buffalo/schema";

import type { CliOptions } from "./cliOptions.js";
import { optionValue } from "./cliOptions.js";
import {
  CliActionError,
  hostedActionError,
  notConnectedError,
  printJson,
  printUsageError,
} from "./cliOutput.js";
import { loginBaseUrl, readAuthToken, readConfig } from "./cliWorkspace.js";

const run = promisify(execFile);

/** The frontmatter is at the top; this is more than any real one needs. */
const HEAD_BYTES = 8192;
const NAME_MAX = 80;
const DESCRIPTION_MAX = 240;
const SKILLS_MAX = 300;
const KEY = /^[a-z][a-z0-9-]{1,39}$/;

export interface FoundSkills {
  source: AgentSkillSource;
  skills: AgentSkill[];
}

function unquote(value: string): string {
  const text = value.trim();
  return text.length >= 2 &&
    (text[0] === '"' || text[0] === "'") &&
    text.at(-1) === text[0]
    ? text.slice(1, -1)
    : text;
}

function clip(text: string, max: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/** A short stable hash of the description: same words, same hash, on any machine. */
export function descriptionHash(description: string): string {
  return createHash("sha256")
    .update(description.trim())
    .digest("hex")
    .slice(0, 12);
}

/** The frontmatter block of a SKILL.md, or null when there isn't one. */
function frontmatterLines(text: string): string[] | null {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    return null;
  }
  const end = lines.findIndex(
    (line, index) => index > 0 && line.trim() === "---",
  );
  return end === -1 ? null : lines.slice(1, end);
}

/** The few frontmatter keys we read: scalars, block scalars (`>`, `|`) and one list. */
export function parseSkillFrontmatter(
  text: string,
): { name: string; description: string; posts: string[] } | null {
  const lines = frontmatterLines(text);
  if (!lines) {
    return null;
  }
  const values = new Map<string, string>();
  const lists = new Map<string, string[]>();
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[index] ?? "");
    if (!match) {
      continue;
    }
    const key = match[1] ?? "";
    const rest = (match[2] ?? "").trim();
    const continued: string[] = [];
    while (index + 1 < lines.length) {
      const next = lines[index + 1] ?? "";
      if (!/^\s+\S/.test(next) && !/^-\s/.test(next)) {
        break;
      }
      continued.push(next.trim());
      index += 1;
    }
    if (/^[>|][+-]?$/.test(rest) || rest === "") {
      const items = continued.filter((line) => line.startsWith("- "));
      if (
        rest === "" &&
        items.length > 0 &&
        items.length === continued.length
      ) {
        lists.set(
          key,
          items.map((item) => unquote(item.slice(2))),
        );
      } else {
        values.set(key, continued.join(" "));
      }
    } else {
      values.set(key, [unquote(rest), ...continued].join(" "));
    }
  }
  const name = clip(values.get("name") ?? "", NAME_MAX);
  if (!name) {
    return null;
  }
  const inline = values.get("posts");
  const posts = (
    inline !== undefined
      ? inline
          .replace(/^\[|\]$/g, "")
          .split(",")
          .map(unquote)
      : (lists.get("posts") ?? [])
  )
    .map((key) => key.trim().toLowerCase())
    .filter((key) => KEY.test(key));
  return {
    name,
    description: clip(values.get("description") ?? "", DESCRIPTION_MAX),
    posts: [...new Set(posts)].slice(0, 10),
  };
}

/** Only the first bytes of the file: the body below the frontmatter is never read. */
async function readHead(path: string): Promise<string | null> {
  let handle;
  try {
    handle = await open(path, "r");
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/** Every `<folder>/<name>/SKILL.md` in one skills folder, by name. */
export async function readSkillsFolder(folder: string): Promise<AgentSkill[]> {
  let entries: string[];
  try {
    entries = await readdir(folder);
  } catch {
    return [];
  }
  const found: AgentSkill[] = [];
  for (const entry of entries.sort()) {
    if (entry.startsWith(".")) {
      continue;
    }
    const head = await readHead(join(folder, entry, "SKILL.md"));
    const parsed = head ? parseSkillFrontmatter(head) : null;
    if (parsed) {
      found.push({ ...parsed, hash: descriptionHash(parsed.description) });
    }
  }
  return found;
}

function merge(...lists: AgentSkill[][]): AgentSkill[] {
  const byName = new Map<string, AgentSkill>();
  for (const skill of lists.flat()) {
    const id = skill.name.toLowerCase();
    if (!byName.has(id)) {
      byName.set(id, skill);
    }
  }
  return [...byName.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, SKILLS_MAX);
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** `owner/name` of the repository a folder is in, from its GitHub remote. */
async function repoAt(dir: string): Promise<string | null> {
  try {
    const { stdout: top } = await run(
      "git",
      ["-C", dir, "rev-parse", "--show-toplevel"],
      { timeout: 5_000 },
    );
    const { stdout } = await run(
      "git",
      ["-C", top.trim(), "config", "--get", "remote.origin.url"],
      { timeout: 5_000 },
    );
    return repoFromRemote(stdout);
  } catch {
    return null;
  }
}

/** The root of the repository a folder is in, or the folder itself. */
async function rootOf(dir: string): Promise<string> {
  try {
    const { stdout } = await run(
      "git",
      ["-C", dir, "rev-parse", "--show-toplevel"],
      { timeout: 5_000 },
    );
    return stdout.trim() || dir;
  } catch {
    return dir;
  }
}

/**
 * Every source's skills. By default: your own folders (`personal`) and the
 * repository you are standing in. `--dir` points at a skills folder, or at a
 * repository root that has `.claude/skills`, instead.
 */
export async function discoverAgentSkills({
  home = homedir(),
  cwd = process.cwd(),
  dir,
}: {
  home?: string;
  cwd?: string;
  dir?: string | undefined;
} = {}): Promise<FoundSkills[]> {
  const found: FoundSkills[] = [];
  const target = dir ? resolve(cwd, dir) : null;
  const repoSkills = async (root: string) => {
    const repo = await repoAt(root);
    const skills = await readSkillsFolder(join(root, ".claude", "skills"));
    if (repo && skills.length > 0) {
      found.push({ source: `repo:${repo}`, skills: merge(skills) });
    }
  };
  if (target) {
    if (await isFolder(join(target, ".claude", "skills"))) {
      await repoSkills(target);
    } else {
      found.push({
        source: "personal",
        skills: merge(await readSkillsFolder(target)),
      });
    }
    return found;
  }
  const personal = merge(
    await readSkillsFolder(join(home, ".claude", "skills")),
    await readSkillsFolder(join(home, ".agents", "skills")),
  );
  found.push({ source: "personal", skills: personal });
  const root = await rootOf(cwd);
  // Standing in your home folder is not standing in a repository.
  if (resolve(root) !== resolve(home)) {
    await repoSkills(root);
  }
  return found;
}

/** A key minted for one agent on the project record (`bpk_…`). */
export function isAgentKey(token: string): boolean {
  return token.startsWith("bpk_");
}

/** Every source's skills as one list for an agent's key, the first of a name winning. */
export function recordSkills(found: readonly FoundSkills[]): AgentSkill[] {
  const byName = new Map<string, AgentSkill>();
  for (const part of found) {
    for (const skill of part.skills) {
      if (!byName.has(skill.name)) {
        byName.set(skill.name, skill);
      }
    }
  }
  return [...byName.values()].slice(0, 300);
}

function plural(count: number): string {
  return `${count} agent skill${count === 1 ? "" : "s"}`;
}

async function session(options: CliOptions) {
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = loginBaseUrl(options, config);
  if (!token) {
    throw notConnectedError(baseUrl);
  }
  return {
    baseUrl,
    token,
    fetch: createAuthenticatedFetch({ baseUrl, token }),
  };
}

export async function skillsCommand(
  subcommand: string | undefined,
  argv: string[],
  options: CliOptions,
): Promise<number> {
  if (subcommand === "sync") {
    return syncSkills(argv, options);
  }
  if (subcommand === "list") {
    return listSkills(options);
  }
  printUsageError(options);
  return 1;
}

async function syncSkills(
  argv: string[],
  options: CliOptions,
): Promise<number> {
  const found = await discoverAgentSkills({ dir: optionValue(argv, "--dir") });
  const total = found.reduce((sum, part) => sum + part.skills.length, 0);
  if (options.dryRun) {
    if (options.json) {
      printJson({ ok: true, dryRun: true, sources: found });
    } else {
      for (const part of found) {
        console.log(`${part.source}  ${plural(part.skills.length)}`);
        for (const skill of part.skills) {
          console.log(
            `  ${skill.name}${skill.posts.length > 0 ? `  → ${skill.posts.join(", ")}` : ""}`,
          );
        }
      }
      console.log(`\nWould sync ${plural(total)}. Nothing was sent.`);
    }
    return 0;
  }
  if (total === 0) {
    throw new CliActionError({
      error: "No agent skills found.",
      next: "Looked for SKILL.md in ~/.claude/skills, ~/.agents/skills and this repository's .claude/skills. Use --dir to point at another folder.",
    });
  }
  const live = await session(options);
  if (isAgentKey(live.token)) {
    // An agent's own key: its skills go on the record, where people run them.
    const response = await live.fetch("/api/agent-keys/self/skills", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ skills: recordSkills(found) }),
    });
    if (!response.ok) {
      throw hostedActionError(response, "sync your agent skills", live.baseUrl);
    }
    const count = recordSkills(found).length;
    if (options.json) {
      printJson({ ok: true, record: true, count });
    } else {
      console.log(`✓ ${plural(count)} on the record`);
      console.log("People on your projects can now run them across projects.");
    }
    return 0;
  }
  for (const part of found) {
    const response = await live.fetch("/api/agent-skills", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(part),
    });
    if (!response.ok) {
      throw hostedActionError(response, "sync your agent skills", live.baseUrl);
    }
  }
  if (options.json) {
    printJson({
      ok: true,
      sources: found.map((part) => ({
        source: part.source,
        count: part.skills.length,
      })),
    });
  } else {
    for (const part of found) {
      console.log(`✓ ${part.source}  ${plural(part.skills.length)}`);
    }
    console.log("Your team sees them on /app/team.");
  }
  return 0;
}

async function listSkills(options: CliOptions): Promise<number> {
  const live = await session(options);
  const response = await live.fetch("/api/agent-skills");
  if (!response.ok) {
    throw hostedActionError(response, "read your agent skills", live.baseUrl);
  }
  const { sources } = agentSkillsResponseSchema.parse(await response.json());
  if (options.json) {
    printJson({ ok: true, sources });
    return 0;
  }
  if (sources.length === 0) {
    console.log("No agent skills yet. Run `buffalo skills sync`.");
    return 0;
  }
  for (const part of sources) {
    console.log(
      `${part.source}  ${plural(part.skills.length)}  synced ${part.syncedAt.slice(0, 10)}`,
    );
    for (const skill of part.skills) {
      console.log(
        `  ${skill.name}${skill.posts.length > 0 ? `  → ${skill.posts.join(", ")}` : ""}`,
      );
    }
  }
  return 0;
}
