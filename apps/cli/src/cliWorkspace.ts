import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ProjectSyncState } from "@buffalo/core/sync";
import {
  parseConfigToml,
  serializeConfigToml,
  type BuffaloConfig,
  type CliOptions,
} from "./cliOptions.js";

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

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function readProjectMarkdown(filePath = "project.md"): Promise<{
  inputPath: string;
  markdown: string;
}> {
  const inputPath = cwdPath(filePath);
  return { inputPath, markdown: await readFile(inputPath, "utf8") };
}

export function statePath(): string {
  return cwdPath(".buffalo", "state.json");
}

export function defaultRemotePath(): string {
  return cwdPath(".buffalo", "remote.project.md");
}

export async function readState(): Promise<ProjectSyncState | null> {
  try {
    return JSON.parse(await readFile(statePath(), "utf8")) as ProjectSyncState;
  } catch {
    return null;
  }
}

export async function writeState(state: ProjectSyncState): Promise<void> {
  const buffaloDir = cwdPath(".buffalo");
  await mkdir(buffaloDir, { recursive: true });
  await writeFile(statePath(), `${JSON.stringify(state, null, 2)}\n`);
}

export async function writeMetadata(
  projectId: string,
  markdown: string,
): Promise<void> {
  await writeState({
    projectId,
    syncState: "local-only",
    lastPushedHash: null,
    lastPulledHash: null,
    localHash: hash(markdown),
    remotePath: defaultRemotePath(),
    remoteHash: null,
  });
}

export async function updateLocalHash(markdown: string): Promise<void> {
  const state = await readState();
  if (!state) {
    return;
  }
  await writeState({
    ...state,
    syncState: state.remoteHash === hash(markdown) ? "synced" : "local-only",
    localHash: hash(markdown),
  });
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
export async function projectIdFor(options: CliOptions): Promise<string | null> {
  return options.project ?? (await readState())?.projectId ?? null;
}
