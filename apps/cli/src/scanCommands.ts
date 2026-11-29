import { projectScanSignals } from "@buffalo/project-client";
import { createProjectRequest } from "@buffalo/project-client";
import {
  candidateToProjectInput,
  createScanIgnoreClient,
} from "@buffalo/project-client";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as clack from "@clack/prompts";
import { isString } from "@buffalo/schema";
import { scanProjects, type ScanCandidate } from "@buffalo/scanner";
import type { CliOptions } from "./cliOptions.js";
import { createHttpProjectReadRepository } from "@buffalo/project-client";
import {
  displayUrl,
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
  readOptional,
} from "./cliWorkspace.js";
import { boundedFetch } from "@buffalo/project-client";

interface LocalIgnoreFile {
  never?: unknown;
}

interface CreatedProjectResponse {
  project?: { id?: unknown };
}

interface ProjectEnrichment {
  description?: string;
  primarySkills?: string[];
  currentAsk?: string;
}

// Detect the distinct projects in a codebase and add the ones you choose.
// Reflects what you built — it does NOT judge quality. Candidates are ranked
// by recency/activity only; you curate (use / skip / never). Chosen ones are
// created link-only (publishing stays explicit).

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
  body: ReturnType<typeof candidateToProjectInput>,
): Promise<{ id: string }> {
  const res = await createProjectRequest(
    { baseUrl, token },
    JSON.stringify(body),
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
  const data: CreatedProjectResponse = await res.json();
  if (!isString(data.project?.id)) {
    throw new Error("Hosted project response did not include an id.");
  }
  return { id: data.project.id };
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

async function enrichProjects(
  baseUrl: string,
  token: string,
  created: { title: string; projectId: string }[],
): Promise<void> {
  for (const project of created) {
    clack.note(project.title, "Add detail");

    const description = await clack.text({
      message: "One-line summary (enter to skip)",
    });
    if (clack.isCancel(description)) {
      return;
    }
    const skills = await clack.text({
      message: "Key skills, comma-separated (enter to skip)",
    });
    if (clack.isCancel(skills)) {
      return;
    }
    const currentAsk = await clack.text({
      message: "Current ask — what do you want a viewer to do? (enter to skip)",
    });
    if (clack.isCancel(currentAsk)) {
      return;
    }

    const body: ProjectEnrichment = {};
    if (isString(description) && description.trim()) {
      body["description"] = description.trim();
    }
    if (isString(skills) && skills.trim()) {
      body["primarySkills"] = skills
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 8);
    }
    if (isString(currentAsk) && currentAsk.trim()) {
      body["currentAsk"] = currentAsk.trim();
    }
    if (Object.keys(body).length === 0) {
      continue;
    }

    const res = await boundedFetch(
      `${baseUrl}/api/builder/projects/${project.projectId}`,
      {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      },
    );
    if (res.ok) {
      clack.log.success(`Updated ${project.title}`);
    } else {
      clack.log.error(`Couldn't update ${project.title}`);
    }
  }
}

type BuffaloWorkRecord = {
  project: {
    title: string;
    summary: string;
  };
  recentWork: string[];
  evidenceFound: string[];
  missingEvidence: string[];
  nextBestProof: string;
  suggestedWorkEntry: string;
  privacyReceipt: string[];
  sourceSignals: {
    manifests: string[];
    languages: string[];
    sourceFileCount: number;
    commitCount: number;
  };
};

type SavedWorkRecordFile = {
  ok: true;
  savedAt: string;
  record: BuffaloWorkRecord;
};

function sentence(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return trimmed;
  }
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function bulletList(items: string[]): string[] {
  return items.length > 0 ? items.map((item) => `• ${item}`) : ["• None yet"];
}

function recordPrivacyReceipt(saved: boolean): string[] {
  return [
    "Read local metadata from README.md, manifests, and git history.",
    "Did not upload raw source files.",
    "Did not read .env, secrets, node_modules, or your home directory.",
    saved
      ? "Saved only local .buffalo/ files. Public profile unchanged."
      : "Saved nothing. Public profile unchanged.",
  ];
}

function evidenceFoundFor(candidate: ScanCandidate): string[] {
  const signals = candidate.localSignals;
  const found: string[] = [];
  if (signals?.readmeSummary || signals?.readmeExcerpt) {
    found.push("README.md");
  }
  for (const manifest of signals?.manifests ?? []) {
    found.push(manifest);
  }
  if (candidate.recency.commitCount > 0) {
    found.push(
      `git history: ${candidate.recency.commitCount} commit${
        candidate.recency.commitCount === 1 ? "" : "s"
      }`,
    );
  }
  if ((signals?.sourceFileCount ?? 0) > 0) {
    found.push(
      `${candidate.languages[0] ?? "source"} source files: ${signals?.sourceFileCount ?? 0}`,
    );
  }
  for (const url of candidate.evidenceUrls) {
    found.push(`evidence URL: ${url}`);
  }
  if (candidate.githubRepoUrl) {
    found.push(`GitHub repo: ${candidate.githubRepoUrl}`);
  }
  return [...new Set(found)];
}

function missingEvidenceFor(candidate: ScanCandidate): string[] {
  const missing: string[] = [];
  if (candidate.evidenceUrls.length === 0 && !candidate.githubRepoUrl) {
    missing.push(
      "No public demo, screenshot, write-up, repo URL, or evidence link attached.",
    );
  }
  if ((candidate.recentWork ?? []).length === 0) {
    missing.push("No recent git work surfaced for this record yet.");
  }
  return missing;
}

function nextBestProofFor(record: {
  missingEvidence: string[];
  projectTitle: string;
}): string {
  if (record.missingEvidence.length === 0) {
    return "Pick the strongest existing evidence link and attach it before sharing externally.";
  }
  return `Attach a screenshot, demo link, repo URL, write-up, or 30-second walkthrough for ${record.projectTitle} before sharing externally.`;
}

function suggestedWorkEntryFor(candidate: ScanCandidate): string {
  const recent = candidate.recentWork?.[0];
  if (recent) {
    return recent;
  }
  return `Built ${candidate.summary.replace(/[.!?]$/g, "")}.`;
}

function buildWorkRecord(
  candidate: ScanCandidate,
  saved = false,
): BuffaloWorkRecord {
  const missingEvidence = missingEvidenceFor(candidate);
  return {
    project: {
      title: candidate.title,
      summary: sentence(candidate.resumeSummary ?? candidate.summary),
    },
    recentWork: candidate.recentWork ?? [],
    evidenceFound: evidenceFoundFor(candidate),
    missingEvidence,
    nextBestProof: nextBestProofFor({
      missingEvidence,
      projectTitle: candidate.title,
    }),
    suggestedWorkEntry: suggestedWorkEntryFor(candidate),
    privacyReceipt: recordPrivacyReceipt(saved),
    sourceSignals: {
      manifests: candidate.localSignals?.manifests ?? [],
      languages: candidate.languages,
      sourceFileCount: candidate.localSignals?.sourceFileCount ?? 0,
      commitCount: candidate.recency.commitCount,
    },
  };
}

function recordNextCommands(saved: boolean): string[] {
  return saved
    ? ["buffalo export mentor-update", "buffalo export profile-draft"]
    : ["buffalo record --save", "buffalo export mentor-update"];
}

function recordToMarkdown(record: BuffaloWorkRecord): string {
  return [
    `# ${record.project.title}`,
    "",
    "Private Buffalo work record.",
    "",
    "## What it is",
    record.project.summary,
    "",
    "## Recent work",
    ...bulletList(record.recentWork),
    "",
    "## Evidence found",
    ...bulletList(record.evidenceFound),
    "",
    "## Missing evidence",
    ...bulletList(record.missingEvidence),
    "",
    "## Next best proof",
    record.nextBestProof,
    "",
    "## Suggested work entry",
    record.suggestedWorkEntry,
    "",
    "## Privacy receipt",
    ...bulletList(record.privacyReceipt),
    "",
  ].join("\n");
}

function recordToText(record: BuffaloWorkRecord, saved: boolean): string {
  return [
    "Buffalo work record preview",
    "",
    "Project",
    record.project.title,
    record.project.summary,
    "",
    "Recent work",
    ...bulletList(record.recentWork),
    "",
    "Evidence found",
    ...bulletList(record.evidenceFound),
    "",
    "Missing evidence",
    ...bulletList(record.missingEvidence),
    "",
    "Next best proof",
    record.nextBestProof,
    "",
    "Suggested private work entry",
    record.suggestedWorkEntry,
    "",
    "Privacy receipt",
    ...bulletList(record.privacyReceipt),
    "",
    saved ? "Saved local files" : "Next",
    ...recordNextCommands(saved),
  ].join("\n");
}

async function scanTopWorkRecord(
  options: CliOptions,
  saved = false,
): Promise<BuffaloWorkRecord> {
  const result = await scanProjects({
    cwd: process.cwd(),
    sinceDays: options.daysSet ? options.days : undefined,
  });
  const candidate = result.candidates[0];
  if (!candidate) {
    throw new Error("No project-like work detected in this folder yet.");
  }
  return buildWorkRecord(candidate, saved);
}

async function saveLocalWorkRecord(record: BuffaloWorkRecord): Promise<void> {
  const dir = cwdPath(".buffalo");
  await mkdir(dir, { recursive: true });
  const savedAt = new Date().toISOString();
  const savedFile: SavedWorkRecordFile = { ok: true, savedAt, record };
  await writeFile(join(dir, "record.md"), recordToMarkdown(record), "utf8");
  await writeFile(
    join(dir, "projects.json"),
    JSON.stringify(savedFile, null, 2),
    "utf8",
  );
  const workPath = join(dir, "work.jsonl");
  const prior = (await readOptional(workPath)) ?? "";
  const event = {
    id: randomUUID(),
    createdAt: savedAt,
    source: "buffalo-record",
    projectTitle: record.project.title,
    title: record.suggestedWorkEntry,
    visibility: "private",
  };
  await writeFile(workPath, `${prior}${JSON.stringify(event)}\n`, "utf8");
}

async function readSavedWorkRecord(): Promise<BuffaloWorkRecord | null> {
  const text = await readOptional(cwdPath(".buffalo", "projects.json"));
  if (!text) {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as Partial<SavedWorkRecordFile>;
    return parsed.record ?? null;
  } catch {
    return null;
  }
}

export async function recordCommand(options: CliOptions): Promise<number> {
  const saved = options.save;
  const record = await scanTopWorkRecord(options, saved);
  if (saved) {
    await saveLocalWorkRecord(record);
  }
  if (options.json) {
    printJson({
      ok: true,
      saved,
      record,
      nextCommands: recordNextCommands(saved),
    });
    return 0;
  }
  console.log(
    options.markdown ? recordToMarkdown(record) : recordToText(record, saved),
  );
  return 0;
}

function mentorUpdate(record: BuffaloWorkRecord): string {
  return [
    `Subject: Quick update on ${record.project.title}`,
    "",
    `This week I worked on ${record.project.title}: ${record.project.summary}`,
    "",
    "What changed:",
    ...bulletList(
      record.recentWork.length
        ? record.recentWork
        : [record.suggestedWorkEntry],
    ),
    "",
    "What I could use feedback on:",
    `• ${record.nextBestProof}`,
    "",
    "Source signals:",
    ...bulletList(record.evidenceFound),
  ].join("\n");
}

function profileDraft(record: BuffaloWorkRecord): string {
  return [
    `# ${record.project.title}`,
    "",
    record.project.summary,
    "",
    "## Recent work",
    ...bulletList(record.recentWork),
    "",
    "## Evidence",
    ...bulletList(record.evidenceFound),
    "",
    "## Before sharing publicly",
    ...bulletList(
      record.missingEvidence.length
        ? record.missingEvidence
        : [record.nextBestProof],
    ),
    "",
    "Draft only. Nothing has been published.",
  ].join("\n");
}

export async function exportCommand(
  kind: string | undefined,
  options: CliOptions,
): Promise<number> {
  const savedRecord = await readSavedWorkRecord();
  const generated = !savedRecord;
  const record = savedRecord ?? (await scanTopWorkRecord(options));
  if (kind === "json") {
    printJson({ ok: true, generated, record });
    return 0;
  }
  if (kind === "mentor-update") {
    const text = mentorUpdate(record);
    printJsonOr(options, { ok: true, generated, type: kind, text }, () =>
      console.log(text),
    );
    return 0;
  }
  if (kind === "profile-draft") {
    const text = profileDraft(record);
    printJsonOr(options, { ok: true, generated, type: kind, text }, () =>
      console.log(text),
    );
    return 0;
  }
  throw new Error(
    "Unknown export. Use `buffalo export mentor-update`, `buffalo export profile-draft`, or `buffalo export json`.",
  );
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

  const created: { title: string; projectId: string; url: string }[] = [];
  for (const candidate of toCreate) {
    const project = await createHostedProject(
      host,
      token,
      candidateToProjectInput(candidate),
    );
    created.push({
      title: candidate.title,
      projectId: project.id,
      url: `${displayUrl(host)}/app/${project.id}`,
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
      `added ${created.length} project(s) (link-only)`,
      created.map((c) => `${c.title} → ${c.url}`),
    );
  }

  if (interactive && created.length > 0) {
    const go = await clack.confirm({
      message: "Go into further detail on these now?",
      initialValue: false,
    });
    if (!clack.isCancel(go) && go) {
      await enrichProjects(host, token, created);
    }
    clack.outro("Done.");
  }

  return 0;
}
