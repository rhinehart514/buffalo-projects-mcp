import { mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { createAuthenticatedFetch } from "@buffalo/project-client";

import type { CliOptions } from "./cliOptions.js";
import { optionValue } from "./cliOptions.js";
import { CliActionError, printJson } from "./cliOutput.js";
import { cwdPath } from "./cliWorkspace.js";

// `buffalo brief` (and `buffalo context --write`): the project's notes (what
// its owners wrote about it) and what moves its Stage next, written where every
// agent in this folder reads it. The notes are edited on the project page,
// never in this file; the first line says when it was written.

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

/** Where the notes go: --path, else .buffalo/context.md, always inside this folder. */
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

/** The file's text: when it was written, then the notes exactly as the record words them. */
export function recordBriefFile(markdown: string, at: Date): string {
  return `<!-- buffalo notes · ${at.toISOString()} · edit them on the project page, not here -->\n\n${scrubSecrets(markdown).trimEnd()}\n`;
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
  const text = recordBriefFile(await response.text(), new Date());
  const target = contextTarget(argv);
  if (options.dryRun) {
    if (options.json) {
      printJson({
        ok: true,
        dryRun: true,
        path: target.relPath,
        text,
      });
    } else {
      process.stdout.write(text);
    }
    return 0;
  }
  await mkdir(dirname(target.absolute), { recursive: true });
  await writeFile(target.absolute, text, "utf8");
  if (options.json) {
    printJson({ ok: true, path: target.relPath });
  } else if (!options.quiet) {
    console.log(`Wrote ${target.relPath}: the project's notes and what moves its Stage next.`);
  }
  return 0;
}
