import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  createAuthenticatedFetch,
  listProjects,
  recordRoutes,
} from "@buffalo/project-client";

import { recordProjectSchema } from "@buffalo/schema";

import { CliActionError } from "./cliOutput.js";
import {
  parseConfigToml,
  serializeConfigToml,
  type BuffaloConfig,
  type CliOptions,
} from "./cliOptions.js";

/** The folder's .buffalo/state.json: which project it is and its last sync. */
interface ProjectSyncState {
  projectId: string;
  syncState:
    | "missing"
    | "untracked"
    | "local-only"
    | "remote-only"
    | "synced"
    | "diverged";
  lastPushedHash: string | null;
  lastPulledHash?: string | null;
  localHash: string | null;
  remotePath?: string;
  remoteHash?: string | null;
}

const execFileAsync = promisify(execFile);
const keychainService = "buffalo-cli";
const keychainAccount = "buffalo-token";
export const defaultHostedBaseUrl = "https://buffaloprojects.com";

export function cwdPath(...parts: string[]): string {
  return resolve(process.cwd(), ...parts);
}

export function configPath(): string {
  return resolve(
    process.env["BUFFALO_CONFIG_HOME"] ??
      process.env["XDG_CONFIG_HOME"] ??
      join(homedir(), ".config"),
    "buffalo",
    "config.toml",
  );
}

export async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

export async function readConfig(): Promise<BuffaloConfig> {
  const text = await readOptional(configPath());
  return text ? parseConfigToml(text) : {};
}

export async function writeConfig(config: BuffaloConfig): Promise<void> {
  const path = configPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, serializeConfigToml(config, { includeToken: true }), {
    mode: 0o600,
  });
}

export async function readKeychainToken(): Promise<string | null> {
  if (process.platform !== "darwin") {
    return null;
  }

  try {
    const { stdout } = await execFileAsync("security", [
      "find-generic-password",
      "-a",
      keychainAccount,
      "-s",
      keychainService,
      "-w",
    ]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function writeKeychainToken(token: string): Promise<boolean> {
  if (process.platform !== "darwin") {
    return false;
  }

  try {
    await execFileAsync("security", [
      "add-generic-password",
      "-a",
      keychainAccount,
      "-s",
      keychainService,
      "-w",
      token,
      "-U",
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function readAuthToken(
  config: BuffaloConfig,
): Promise<string | undefined> {
  return (await readAuthState(config)).token;
}

export async function readAuthState(config: BuffaloConfig): Promise<{
  token?: string;
  source: "environment" | "os-keychain" | "config-fallback" | "missing";
}> {
  if (process.env["BUFFALO_TOKEN"]) {
    return { token: process.env["BUFFALO_TOKEN"], source: "environment" };
  }

  const keychainToken = await readKeychainToken();
  if (keychainToken) {
    return { token: keychainToken, source: "os-keychain" };
  }

  if (config.token) {
    return { token: config.token, source: "config-fallback" };
  }

  return { source: "missing" };
}

export function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function statePath(): string {
  return cwdPath(".buffalo", "state.json");
}

export async function readState(): Promise<ProjectSyncState | null> {
  try {
    return JSON.parse(await readFile(statePath(), "utf8")) as ProjectSyncState;
  } catch {
    return null;
  }
}

function isHttpUrl(value: string | undefined): boolean {
  return Boolean(value && /^https?:\/\//i.test(value));
}

export function hostedBaseUrl(
  options: CliOptions,
  config: BuffaloConfig,
): string | undefined {
  return isHttpUrl(options.remote) ? options.remote : config.syncBaseUrl;
}

export function loginBaseUrl(
  options: CliOptions,
  config: BuffaloConfig,
): string {
  return hostedBaseUrl(options, config) ?? defaultHostedBaseUrl;
}

/** The saved login as a hosted session, or null when there is none. */
export async function connect(
  options: CliOptions,
): Promise<{ baseUrl: string; token: string } | null> {
  const config = await readConfig();
  const token = await readAuthToken(config);
  return token ? { baseUrl: loginBaseUrl(options, config), token } : null;
}

/** The record project this folder works on: --project, else .buffalo/state.json. */
export async function projectIdFor(
  options: CliOptions,
): Promise<string | null> {
  return options.project ?? (await readState())?.projectId ?? null;
}

/** Keep the folder's project in .buffalo/state.json, so hooks and later commands find it. */
export async function rememberProject(projectId: string): Promise<void> {
  const current = await readState();
  if (current?.projectId === projectId) {
    return;
  }
  const next: ProjectSyncState = {
    syncState: "remote-only",
    lastPushedHash: null,
    localHash: null,
    ...current,
    projectId,
  };
  await mkdir(dirname(statePath()), { recursive: true });
  await writeFile(statePath(), `${JSON.stringify(next, null, 2)}\n`, "utf8");
}

async function gitOrigin(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["remote", "get-url", "origin"],
      { cwd: process.cwd() },
    );
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

// The CLI has no zod of its own: it reads the record's answers with the
// schemas it shares, keeping only the fields it uses.
const emptyAnswer = recordProjectSchema.pick({}).strip();
const lookupSchema = emptyAnswer.extend({
  match: emptyAnswer
    .extend({ project: recordProjectSchema.pick({ id: true }).strip() })
    .nullable(),
});

/**
 * The folder's project: --project, .buffalo/state.json, or the project this
 * repo's origin is attached to on the record. Null when none of them says.
 */
export async function folderProject(
  session: { baseUrl: string; token: string },
  options: CliOptions,
): Promise<{
  projectId: string;
  from: "flag" | "state" | "git-remote";
} | null> {
  if (options.project) {
    return { projectId: options.project, from: "flag" };
  }
  const saved = (await readState())?.projectId;
  if (saved) {
    return { projectId: saved, from: "state" };
  }
  const origin = await gitOrigin();
  if (!origin) {
    return null;
  }
  try {
    const response = await createAuthenticatedFetch(session)(
      recordRoutes.lookup({ kind: "repo", ref: origin }),
    );
    const found = response.ok
      ? lookupSchema.safeParse(await response.json().catch(() => null)).data
          ?.match
      : null;
    return found ? { projectId: found.project.id, from: "git-remote" } : null;
  } catch {
    return null;
  }
}

/**
 * "Which project?" with the answer in it: the projects this login reaches,
 * each with the id to pass, so nobody has to go find one on the site.
 */
export async function whichProjectError(
  session: { baseUrl: string; token: string } | null,
): Promise<CliActionError> {
  const read = session ? await listProjects(session).catch(() => null) : [];
  const projects = read ?? [];
  const host = (session?.baseUrl ?? defaultHostedBaseUrl).replace(/\/+$/u, "");
  const listed = projects
    .slice(0, 8)
    .map((project) => `  ${project.id}  ${project.name}`)
    .join("\n");
  return new CliActionError({
    error: "Which project? This folder isn't linked to one.",
    next: projects.length
      ? `Your projects:\n${listed}\nRun \`buffalo setup --project <id>\` here to link this folder (or pass --project <id> once).`
      : !read
        ? `Your projects could not be read just now. Try again, or pass --project <id> (the id in the project's address on ${host}).`
      : `You have no projects yet. Add one by pasting its repo or site at ${host}/check, then run \`buffalo setup\` here.`,
    baseUrl: host,
  });
}
