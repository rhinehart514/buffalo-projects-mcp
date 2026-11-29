import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { cwdPath } from "./cliWorkspace.js";
import type { BriefSnapshot } from "./contextFile.js";

// Two small local caches under .buffalo/. The session snapshot is what this
// agent session was last told (`buffalo brief --since`); the context sidecar is
// what `buffalo context --write` last wrote, so the file's "changed since"
// section stays the same until something real changes.

export interface SessionBriefState {
  sessionId: string;
  projectId: string;
  /** Epoch ms of the last server check; lets rapid prompts skip the request. */
  checkedAt: number;
  snapshot: BriefSnapshot;
}

export interface ContextSidecar {
  projectId: string;
  hash: string;
  written: BriefSnapshot;
  before: BriefSnapshot | null;
}

const sessionPath = () => cwdPath(".buffalo", "brief-state.json");
const sidecarPath = () => cwdPath(".buffalo", "context-state.json");

async function readJson<T>(path: string): Promise<T | null> {
  try {
    const parsed: T = JSON.parse(await readFile(path, "utf8"));
    return parsed ?? null;
  } catch {
    return null;
  }
}

async function writeJson<T>(path: string, value: T): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
  } catch {
    // A cache: losing it only means the next check starts from a new baseline.
  }
}

export async function readSessionBriefState(
  sessionId: string,
  projectId: string,
): Promise<SessionBriefState | null> {
  const state = await readJson<SessionBriefState>(sessionPath());
  return state?.sessionId === sessionId && state.projectId === projectId
    ? state
    : null;
}

export function saveSessionBriefState(state: SessionBriefState): Promise<void> {
  return writeJson(sessionPath(), state);
}

export async function readContextSidecar(
  projectId: string,
): Promise<ContextSidecar | null> {
  const sidecar = await readJson<ContextSidecar>(sidecarPath());
  return sidecar?.projectId === projectId ? sidecar : null;
}

export function saveContextSidecar(sidecar: ContextSidecar): Promise<void> {
  return writeJson(sidecarPath(), sidecar);
}
