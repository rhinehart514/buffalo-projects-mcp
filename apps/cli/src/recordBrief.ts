import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { createAuthenticatedFetch } from "@buffalo/project-client";

import type { CliOptions } from "./cliOptions.js";
import { optionValue } from "./cliOptions.js";
import { CliActionError, printJson } from "./cliOutput.js";
import { cwdPath } from "./cliWorkspace.js";

// `buffalo brief` (and `buffalo context --write`): the project record's brief
// (what the project is, what agents may touch, what's left before its next
// stage) written where every agent in this folder reads it. The brief is
// edited on the project page, never in this file; the file says which version
// it holds so a stale copy is easy to spot.

const VERSION_LINE = /^<!-- buffalo-brief v(\d+) /u;
const DEFAULT_CONTEXT_PATH = ".buffalo/context.md";
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/gu,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/gu,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/gu,
  /\bAKIA[0-9A-Z]{16}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/gu,
  /\b(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S{8,}/giu,
];

/** The file is shared with teammates and may be committed by accident. */
function scrubSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (out, pattern) => out.replace(pattern, "[redacted]"),
    text,
  );
}

/** Where the brief goes: --path, else .buffalo/context.md, always inside this folder. */
function contextTarget(argv: readonly string[]): {
  absolute: string;
  relPath: string;
} {
  const requested = optionValue([...argv], "--path") ?? DEFAULT_CONTEXT_PATH;
  const absolute = isAbsolute(requested) ? requested : cwdPath(requested);
  const relPath = relative(process.cwd(), absolute);
  if (!relPath || relPath.startsWith("..") || isAbsolute(relPath)) {
    throw new CliActionError({
      error: "The context file has to live inside this folder.",
      next: `Use a path under ${process.cwd()}, e.g. --path ${DEFAULT_CONTEXT_PATH}`,
    });
  }
  return { absolute: resolve(absolute), relPath: relPath.split(sep).join("/") };
}

/** The file's text: a version line, then the brief exactly as the record words it. */
export function recordBriefFile(
  markdown: string,
  version: number,
  at: Date,
): string {
  return `<!-- buffalo-brief v${version} · ${at.toISOString()} · edit it on the project page, not here -->\n\n${scrubSecrets(markdown).trimEnd()}\n`;
}

/** The brief version a file already holds, or null. */
export function fileBriefVersion(text: string): number | null {
  const match = VERSION_LINE.exec(text);
  return match ? Number(match[1]) : null;
}

export async function recordBriefCommand(
  argv: readonly string[],
  options: CliOptions,
  session: { baseUrl: string; token: string },
  projectId: string | null,
): Promise<number> {
  if (!projectId) {
    throw new CliActionError({
      error: "Which project? This folder isn't connected to one.",
      next: "Pass --project <id> (the id in the project's address on Buffalo Projects).",
    });
  }
  const response = await createAuthenticatedFetch(session)(
    `/api/projects/${encodeURIComponent(projectId)}/brief?format=md`,
    { method: "GET", headers: { authorization: `Bearer ${session.token}` } },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new CliActionError({
      error: `The record answered ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}.`,
      next:
        response.status === 404
          ? "Check the project id and that this agent's key can reach it."
          : "Check your connection and the key, then run `buffalo brief` again.",
      baseUrl: session.baseUrl,
      status: response.status,
    });
  }
  const version = Number(response.headers.get("x-buffalo-brief") ?? 0);
  const text = recordBriefFile(await response.text(), version, new Date());
  const target = contextTarget(argv);
  if (options.dryRun) {
    if (options.json) {
      printJson({
        ok: true,
        dryRun: true,
        path: target.relPath,
        version,
        text,
      });
    } else {
      process.stdout.write(text);
    }
    return 0;
  }
  const held = fileBriefVersion(
    await readFile(target.absolute, "utf8").catch(() => ""),
  );
  await mkdir(dirname(target.absolute), { recursive: true });
  await writeFile(target.absolute, text, "utf8");
  if (options.json) {
    printJson({ ok: true, path: target.relPath, version, previous: held });
  } else if (!options.quiet) {
    console.log(
      held !== null && held !== version
        ? `Wrote ${target.relPath}: brief v${version} (it held v${held}).`
        : `Wrote ${target.relPath}: brief v${version}.`,
    );
  }
  return 0;
}
