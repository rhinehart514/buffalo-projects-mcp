import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Git exports repository-local variables while hooks are running. If the CLI
// reads another directory from inside a hook, inheriting those values
// makes every child `git` command read the hook's repository instead of the
// requested cwd. Strip only the repository-selection variables; credentials,
// config, and the user's PATH remain available.
const GIT_REPOSITORY_ENV_VARS = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_WORK_TREE",
] as const;

function gitEnvForCwd(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of GIT_REPOSITORY_ENV_VARS) {
    delete env[name];
  }
  return env;
}

export interface GitCommit {
  date: string;
  subject: string;
  files: string[];
}

export interface GitData {
  isRepo: boolean;
  remoteUrl?: string;
  repositoryPrefix?: string;
  commits: GitCommit[];
}

export async function readGit(
  root: string,
  sinceDays: number,
  paths: string[] = [],
): Promise<GitData> {
  const env = gitEnvForCwd();
  let isRepo = false;
  try {
    await execFileAsync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: root,
      env,
    });
    isRepo = true;
  } catch {
    return { isRepo: false, commits: [] };
  }

  let remoteUrl: string | undefined;
  let repositoryPrefix: string | undefined;
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["rev-parse", "--show-prefix"],
      { cwd: root, env },
    );
    repositoryPrefix = stdout.trim() || undefined;
  } catch {
    // The repository may have disappeared during a scan.
  }
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["remote", "get-url", "origin"],
      {
        cwd: root,
        env,
      },
    );
    remoteUrl = stdout.trim() || undefined;
  } catch {
    // No origin remote is fine.
  }

  const commits: GitCommit[] = [];
  try {
    const args = [
      "log",
      `--since=${sinceDays} days ago`,
      "--name-only",
      "--relative",
      "--pretty=format:\u0001%cI\u001f%s",
    ];
    if (paths.length > 0) args.push("--", ...paths);
    const { stdout } = await execFileAsync("git", args, {
      cwd: root,
      env,
      maxBuffer: 20 * 1024 * 1024,
    });
    let current: GitCommit | null = null;
    for (const line of stdout.split(/\r?\n/)) {
      if (line.startsWith("\u0001")) {
        const rest = line.slice(1);
        const sep = rest.indexOf("\u001f");
        const date = sep === -1 ? rest : rest.slice(0, sep);
        const subject = sep === -1 ? "" : rest.slice(sep + 1);
        current = { date, subject, files: [] };
        commits.push(current);
      } else if (line.trim() && current) {
        current.files.push(line.trim());
      }
    }
  } catch {
    // Shallow clones / empty history are fine.
  }

  return { isRepo, remoteUrl, repositoryPrefix, commits };
}

export function recencyFor(
  git: GitData,
  relDir: string,
): {
  lastCommitAt: string | null;
  commitCount: number;
} {
  const prefix = relDir === "." ? "" : `${relDir}/`;
  let count = 0;
  let last: string | null = null;
  for (const commit of git.commits) {
    const touches =
      prefix === "" || commit.files.some((file) => file.startsWith(prefix));
    if (!touches) {
      continue;
    }
    count += 1;
    if (
      !last ||
      (new Date(commit.date).getTime() || 0) > (new Date(last).getTime() || 0)
    ) {
      last = commit.date;
    }
  }
  return { lastCommitAt: last, commitCount: count };
}

// Commit subjects that are housekeeping, not accomplishment signal.
const TRIVIAL_COMMIT_RE =
  /^(merge\b|revert\b|wip\b|fixup!|squash!|bump\b|release\b|v?\d+\.\d+\.\d+\b|chore\b|chore\(deps\)|deps\b|format(ting)?\b|lint\b|prettier\b|typo\b|cleanup\b|whitespace\b|gitignore\b|initial commit\b)/i;

/**
 * Recent, meaningful commit subjects scoped to a dir — the accomplishment
 * signal (what shipped), most-recent first, deduped, with housekeeping filtered.
 * Deterministic: this surfaces real subjects, it does not judge or rewrite them.
 */
export function recentWorkFor(
  git: GitData,
  relDir: string,
  limit = 6,
): string[] {
  const prefix = relDir === "." ? "" : `${relDir}/`;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const commit of git.commits) {
    const touches =
      prefix === "" || commit.files.some((file) => file.startsWith(prefix));
    if (!touches) {
      continue;
    }
    const subject = commit.subject?.trim();
    if (!subject || subject.length < 10 || TRIVIAL_COMMIT_RE.test(subject)) {
      continue;
    }
    const normalizedSubject = subject.toLowerCase();
    if (seen.has(normalizedSubject)) {
      continue;
    }
    seen.add(normalizedSubject);
    out.push(subject.length > 120 ? `${subject.slice(0, 117)}...` : subject);
    if (out.length >= limit) {
      break;
    }
  }
  return out;
}

// Files that mark a directory as a real project root, not a folder of files.
const PROJECT_MARKERS = [
  ".git",
  "package.json",
  "pyproject.toml",
  "requirements.txt",
  "Cargo.toml",
  "go.mod",
  "Gemfile",
  "pom.xml",
  "build.gradle",
  "composer.json",
  "README.md",
];

// Folders that never hold a project and can be huge. Hidden folders are
// skipped by the leading-dot rule.
const DISCOVERY_SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "vendor",
  "__pycache__",
  "venv",
  "target",
  "Library",
  "Applications",
  "Mail",
  "Music",
  "Movies",
  "Pictures",
  "Public",
]);

export interface DiscoverProjectRootsOptions {
  /** Stop after this many roots (keeps a deep tree bounded). */
  maxRoots?: number;
  /** How far below `start` to look for project roots. */
  maxDepth?: number;
}

/**
 * The project roots at or under `start`. A start that is itself a project is
 * the only root; otherwise the tree is walked, bounded, and every marked
 * directory is taken whole without descending into it. Returns `[]` when
 * nothing project-shaped is found.
 */
export function discoverProjectRoots(
  start: string,
  options: DiscoverProjectRootsOptions = {},
): string[] {
  const maxRoots = options.maxRoots ?? 60;
  const maxDepth = options.maxDepth ?? 2;
  const out = new Set<string>();

  function visit(dirAbs: string, depth: number): void {
    if (out.size >= maxRoots || depth > maxDepth) {
      return;
    }
    if (PROJECT_MARKERS.some((name) => existsSync(join(dirAbs, name)))) {
      out.add(dirAbs);
      return;
    }
    let entries;
    try {
      entries = readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.size >= maxRoots) {
        return;
      }
      if (
        !entry.isDirectory() ||
        entry.name.startsWith(".") ||
        DISCOVERY_SKIP_DIRS.has(entry.name)
      ) {
        continue;
      }
      visit(join(dirAbs, entry.name), depth + 1);
    }
  }

  visit(start, 0);
  return [...out];
}

/** "git@github.com:Owner/Repo.git" or "https://github.com/owner/repo" → "owner/repo". */
export function repoFromRemote(remote: string): string | null {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(
    remote.trim(),
  );
  return match ? `${match[1]}/${match[2]}`.toLowerCase() : null;
}
