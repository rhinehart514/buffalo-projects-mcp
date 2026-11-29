import type { Project } from "@buffalo/schema";

export type ProjectSyncStateName =
  | "missing"
  | "untracked"
  | "local-only"
  | "remote-only"
  | "synced"
  | "diverged";

export interface ProjectSyncState {
  projectId: string;
  syncState: ProjectSyncStateName;
  lastPushedHash: string | null;
  lastPulledHash?: string | null;
  localHash: string | null;
  remotePath?: string;
  remoteHash?: string | null;
}

export interface ProjectSyncStatusInput {
  hasProject: boolean;
  hasMetadata: boolean;
  localHash: string | null;
  remoteHash: string | null;
}

export interface SyncDecision {
  ok: boolean;
  error?: string;
}

export interface ProjectRemoteSnapshot {
  markdown: string;
  hash: string;
  url?: string;
  updatedAt?: string;
  /** Asks the pushed file named: how many became private drafts, and why any did not. */
  asks?: { drafted: number; skipped: string[] };
}

export interface ProjectMarkdownSyncRepository {
  read(): Promise<ProjectRemoteSnapshot | null>;
  write(
    markdown: string,
    options?: {
      force?: boolean;
      lastPulledHash?: string | null;
    },
  ): Promise<ProjectRemoteSnapshot>;
}

export interface ProjectReadRepository {
  list(): Promise<Project[]>;
  get(projectId: string): Promise<Project | null>;
}

export function classifyProjectSyncState(
  input: ProjectSyncStatusInput,
): ProjectSyncStateName {
  if (!input.hasProject && input.remoteHash) {
    return "remote-only";
  }

  if (!input.hasProject) {
    return "missing";
  }

  if (!input.hasMetadata) {
    return "untracked";
  }

  if (input.remoteHash && input.remoteHash === input.localHash) {
    return "synced";
  }

  if (input.remoteHash) {
    return "diverged";
  }

  return "local-only";
}

export function decideProjectPush(input: {
  remoteHash: string | null;
  lastPulledHash: string | null | undefined;
  force?: boolean;
}): SyncDecision {
  if (
    input.remoteHash &&
    input.remoteHash !== (input.lastPulledHash ?? null) &&
    !input.force
  ) {
    return {
      ok: false,
      error:
        "Remote changed since the last pull. Re-run with --force to overwrite deliberately.",
    };
  }

  return { ok: true };
}

export function decideProjectPull(input: {
  localHash: string | null;
  recordedLocalHash: string | null | undefined;
  hasLocalProject: boolean;
  force?: boolean;
}): SyncDecision {
  if (
    input.hasLocalProject &&
    input.localHash &&
    !input.recordedLocalHash &&
    !input.force
  ) {
    return {
      ok: false,
      error:
        "Local project.md is not tracked by Buffalo yet. Re-run with --force to overwrite deliberately.",
    };
  }

  if (
    input.hasLocalProject &&
    input.localHash &&
    input.recordedLocalHash &&
    input.localHash !== input.recordedLocalHash &&
    !input.force
  ) {
    return {
      ok: false,
      error:
        "Local project.md has untracked changes. Re-run with --force to overwrite deliberately.",
    };
  }

  return { ok: true };
}
