import { createHash } from "node:crypto";

// These parser policies preserve the URL spelling and remote formats accepted by each published adapter.
export function normalizeGitHubUrl(
  raw: string | undefined | null,
): string | undefined {
  if (!raw) {
    return undefined;
  }
  const value = raw.trim().replace(/^git\+/, "");
  const ssh = /^git@github\.com:(.+?)(?:\.git)?$/.exec(value);
  if (ssh?.[1]) {
    return `https://github.com/${ssh[1]}`;
  }
  const https = /^https?:\/\/github\.com\/(.+?)(?:\.git)?$/.exec(value);
  if (https?.[1]) {
    return `https://github.com/${https[1]}`;
  }
  return undefined;
}

/** Canonicalize GitHub URLs before they participate in stable evidence keys. */
export function normalizeHostUrl(
  raw: string | undefined | null,
): string | undefined {
  if (!raw) {
    return undefined;
  }
  const value = raw.trim().replace(/^git\+/, "");
  const ssh = /^git@github\.com:(.+?)(?:\.git)?$/.exec(value);
  if (ssh?.[1]) {
    return `https://github.com/${ssh[1]}`.toLowerCase();
  }
  const https = /^https?:\/\/github\.com\/(.+?)(?:\.git)?$/i.exec(value);
  if (https?.[1]) {
    return `https://github.com/${https[1]}`.toLowerCase().replace(/\/+$/g, "");
  }
  return value.replace(/\/+$/g, "").toLowerCase();
}

export function sourceKeyForRoot(path: string): string {
  return `root:${createHash("sha256").update(path).digest("hex").slice(0, 12)}`;
}

/** `git@github.com:owner/name.git` or `https://github.com/owner/name` → owner/name. */
export function parseGitRemote(url: string): string | null {
  const trimmed = url
    .trim()
    .replace(/\/+$/u, "")
    .replace(/\.git$/u, "");
  const match = /[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/u.exec(trimmed);
  if (!match) {
    return null;
  }
  const owner = match[1];
  const name = match[2];
  if (!owner || !name || owner === "." || name === ".") {
    return null;
  }
  return `${owner}/${name}`;
}

/** "git@github.com:Owner/Repo.git" or "https://github.com/owner/repo" → "owner/repo". */
export function repoFromRemote(remote: string): string | null {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(
    remote.trim(),
  );
  return match ? `${match[1]}/${match[2]}`.toLowerCase() : null;
}
