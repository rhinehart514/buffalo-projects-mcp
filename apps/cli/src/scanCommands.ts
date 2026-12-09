import {
  candidateToProjectInput,
  createdProjectId,
  createHttpProjectReadRepository,
  createProjectRequest,
  createScanIgnoreClient,
  projectScanSignals,
} from "@buffalo/project-client";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as clack from "@clack/prompts";
import { isString } from "@buffalo/schema";
import { scanProjects, type ScanCandidate } from "@buffalo/scanner";
import type { CliOptions } from "./cliOptions.js";
import {
  hostedActionError,
  notConnectedError,
  ok,
  printJson,
  printJsonOr,
} from "./cliOutput.js";
import {
  cwdPath,
  loginBaseUrl,
  readAuthToken,
  readConfig,
} from "./cliWorkspace.js";

interface LocalIgnoreFile {
  never?: unknown;
}

// Detect the distinct projects in a codebase and add the ones you choose.
// Reflects what you built — it does NOT judge quality. Candidates are ranked
// by recency/activity only; you curate (use / skip / never). Chosen ones are
// created private (publishing stays explicit).

export function scanIsPreviewOnly(
  options: Pick<CliOptions, "dryRun" | "json" | "yes">,
): boolean {
  return options.dryRun || (options.json && !options.yes);
}

function ignorePath(): string {
  return cwdPath(".buffalo", "ignore.json");
}

async function readLocalIgnore(): Promise<string[]> {
  try {
    const data: LocalIgnoreFile = JSON.parse(
      await readFile(ignorePath(), "utf8"),
    );
    return Array.isArray(data.never) ? data.never.filter(isString) : [];
  } catch {
    return [];
  }
}

async function writeLocalIgnore(keys: string[]): Promise<void> {
  await mkdir(cwdPath(".buffalo"), { recursive: true });
  await writeFile(
    ignorePath(),
    `${JSON.stringify({ never: [...new Set(keys)] }, null, 2)}\n`,
  );
}

async function readRemoteIgnore(
  baseUrl: string,
  token: string,
): Promise<string[]> {
  return createScanIgnoreClient({ baseUrl, token }).read();
}

async function writeRemoteIgnore(
  baseUrl: string,
  token: string,
  keys: string[],
): Promise<boolean> {
  try {
    return (await createScanIgnoreClient({ baseUrl, token }).write(keys)).ok;
  } catch {
    return false;
  }
}

async function createHostedProject(
  baseUrl: string,
  token: string,
  candidate: ScanCandidate,
): Promise<string> {
  const res = await createProjectRequest(
    { baseUrl, token },
    candidateToProjectInput(candidate),
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw hostedActionError(
      res,
      "create the project",
      baseUrl,
      detail || undefined,
    );
  }
  return createdProjectId(res);
}

function candidateHint(candidate: ScanCandidate): string {
  const bits: string[] = [candidate.groupingKind];
  if (candidate.recency.commitCount > 0) {
    bits.push(`${candidate.recency.commitCount} commits`);
  }
  if (candidate.skills.length > 0) {
    bits.push(candidate.skills.slice(0, 3).join("/"));
  }
  if (candidate.dedupe) {
    bits.push("already on your page");
  }
  return bits.join(" · ");
}

export async function scanCommand(options: CliOptions): Promise<number> {
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = loginBaseUrl(options, config);
  const host = baseUrl.replace(/\/+$/g, "");
  const previewOnly = scanIsPreviewOnly(options);
  // A dry run, or JSON without explicit --yes, is a local preview, so it
  // doesn't require auth; account writes remain token-gated.
  if (!token && !previewOnly) {
    throw notConnectedError(baseUrl);
  }

  let existingRepoUrls: string[] = [];
  let existingTitles: string[] = [];
  if (token) {
    try {
      const projects = await createHttpProjectReadRepository({
        baseUrl: host,
        token,
      }).list();
      ({ existingRepoUrls, existingTitles } = projectScanSignals(projects));
    } catch {
      // Listing is best-effort; the scan still runs without dedupe.
    }
  }

  const ignoreKeys = [
    ...new Set([
      ...(await readLocalIgnore()),
      ...(token ? await readRemoteIgnore(host, token) : []),
    ]),
  ];

  // scanProjects is container-aware: run inside a repo it scans that one repo;
  // run in a folder of repos (a home or dev directory) it finds each real
  // project and scans it, instead of surfacing loose folders as projects.
  const result = await scanProjects({
    cwd: process.cwd(),
    sinceDays: options.daysSet ? options.days : undefined,
    existingRepoUrls,
    existingTitles,
    ignoreKeys,
  });

  if (result.candidates.length === 0) {
    printJsonOr(options, { ok: true, created: [], candidates: [] }, () =>
      console.log("No new projects detected in this codebase."),
    );
    return 0;
  }

  if (previewOnly) {
    if (options.json) {
      printJson({ ok: true, dryRun: true, ...result });
    } else {
      console.log(`\nWould add ${result.candidates.length} project(s):`);
      for (const candidate of result.candidates) {
        console.log(`  - ${candidate.title}  [${candidateHint(candidate)}]`);
      }
    }
    return 0;
  }

  // Past the preview gate, everything writes — require auth.
  if (!token) {
    throw notConnectedError(baseUrl);
  }

  const interactive =
    !options.json &&
    !options.yes &&
    Boolean(process.stdin.isTTY) &&
    Boolean(process.stdout.isTTY);

  let toCreate: ScanCandidate[];
  let toNever: ScanCandidate[] = [];

  if (!interactive) {
    toCreate = result.candidates.filter((c) => !c.dedupe);
  } else {
    clack.intro("buffalo scan");
    const useSel = await clack.multiselect({
      message: "Which projects should we add? (space toggles, enter confirms)",
      options: result.candidates.map((c) => ({
        value: c.key,
        label: c.title,
        hint: candidateHint(c),
      })),
      initialValues: result.candidates
        .filter((c) => !c.dedupe)
        .map((c) => c.key),
      required: false,
    });
    if (clack.isCancel(useSel)) {
      clack.cancel("Cancelled — nothing added.");
      return 1;
    }
    const useKeys = new Set(useSel as string[]);
    toCreate = result.candidates.filter((c) => useKeys.has(c.key));

    const rest = result.candidates.filter((c) => !useKeys.has(c.key));
    if (rest.length > 0) {
      const neverSel = await clack.multiselect({
        message:
          "Mark any of the rest as NEVER? (won't reappear on future scans)",
        options: rest.map((c) => ({
          value: c.key,
          label: c.title,
          hint: candidateHint(c),
        })),
        initialValues: [],
        required: false,
      });
      if (clack.isCancel(neverSel)) {
        clack.cancel("Cancelled — nothing added.");
        return 1;
      }
      const neverKeys = new Set(neverSel as string[]);
      toNever = rest.filter((c) => neverKeys.has(c.key));
    }
  }

  const created: { title: string; projectId: string }[] = [];
  for (const candidate of toCreate) {
    created.push({
      title: candidate.title,
      projectId: await createHostedProject(host, token, candidate),
    });
  }

  let remoteSynced = true;
  if (toNever.length > 0) {
    const allNever = [...ignoreKeys, ...toNever.map((c) => c.key)];
    await writeLocalIgnore(allNever);
    remoteSynced = await writeRemoteIgnore(host, token, allNever);
  }

  if (options.json) {
    printJson({
      ok: true,
      created,
      never: toNever.map((c) => c.key),
      remoteSynced,
    });
    return 0;
  }

  if (created.length === 0) {
    console.log("\nNothing added.");
  } else {
    ok(
      `added ${created.length} private project(s)`,
      created.map((c) => `${c.title} (${c.projectId})`),
    );
  }

  if (interactive) {
    clack.outro("Done.");
  }

  return 0;
}
