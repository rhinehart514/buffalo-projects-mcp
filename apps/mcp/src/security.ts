import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";

/** Return a useful label without exposing a user's full local path. */
export function redactedRootLabel(path: string): string {
  const home = homedir();
  if (path === home) {
    return "~";
  }
  if (path.startsWith(`${home}/`)) {
    const rel = relative(home, path);
    const parts = rel.split("/");
    return `~/${parts.slice(Math.max(0, parts.length - 2)).join("/")}`;
  }
  return basename(path) || path;
}

/** Refuse roots whose contents would be disproportionate or credential-like. */
export function isUnsafeScanRoot(path: string): string | null {
  const home = homedir();
  if (path === "/" || /^[A-Z]:\\?$/i.test(path)) {
    return "Refusing to scan a whole filesystem root.";
  }
  if (path === home) {
    return "Refusing to scan the entire home folder. Pass narrower approved roots such as ~/Projects or ~/Developer.";
  }
  const rel = path.startsWith(`${home}/`) ? relative(home, path) : path;
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (
    parts.some((part) =>
      [".ssh", ".gnupg", ".aws", "Library", "Mail"].includes(part),
    )
  ) {
    return "Refusing to scan a sensitive system, credential, or mail folder.";
  }
  return null;
}

export function realScanRoot(path: string): { path: string; error?: string } {
  const expanded = path.startsWith("~/")
    ? join(homedir(), path.slice(2))
    : path;
  const absolute = resolve(expanded);
  if (!existsSync(absolute)) {
    return { path: absolute, error: "Root does not exist." };
  }
  try {
    const real = realpathSync(absolute);
    return { path: real, error: isUnsafeScanRoot(real) ?? undefined };
  } catch {
    return { path: absolute, error: "Root is not readable." };
  }
}

/** Parse the HTTP Authorization shape shared by stdio-compatible adapters. */
export function bearerToken(
  value: string | string[] | undefined,
): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const match = raw ? /^Bearer\s+(.+)$/i.exec(raw.trim()) : undefined;
  return match?.[1]?.trim() || undefined;
}
