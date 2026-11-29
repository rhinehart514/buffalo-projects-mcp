import { createProjectRequest } from "@buffalo/project-client";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import {
  classifyProjectSyncState,
  decideProjectPull,
  decideProjectPush,
} from "@buffalo/core/sync";
import {
  appendEvidenceMarkdown,
  appendMilestoneMarkdown,
  examplesForTemplate,
  localDateString,
  projectFromMarkdown,
  projectTemplateTypes,
} from "@buffalo/projectmd";
import {
  projectResponseSchema,
  projectSchema,
  type ProjectTemplateType,
} from "@buffalo/schema";
import type { CliOptions } from "./cliOptions.js";
import { createHttpProjectSyncRepository } from "./hostedRepositories.js";
import { lintProject } from "./localCommands.js";
import { displayUrl, ok, printJson, printJsonOr } from "./cliOutput.js";
import {
  cwdPath,
  exists,
  hash,
  hostedBaseUrl,
  readAuthToken,
  readConfig,
  readOptional,
  readProjectMarkdown,
  readState,
  resolveRemotePath,
  statePath,
  stateProjectId,
  updateLocalHash,
  writeState,
} from "./cliWorkspace.js";

const execFileAsync = promisify(execFile);

export async function statusProject(options: CliOptions): Promise<number> {
  const projectPath = cwdPath("project.md");
  const metadataPath = statePath();
  const hasProject = await exists(projectPath);
  const hasMetadata = await exists(metadataPath);
  const markdown = hasProject ? await readFile(projectPath, "utf8") : "";
  const state = await readState();
  const config = await readConfig();
  const token = await readAuthToken(config);
  const localHash = hasProject ? hash(markdown) : null;
  const baseUrl = hostedBaseUrl(options, config);
  const remotePath = baseUrl ?? resolveRemotePath(options, state);
  const remoteSnapshot = baseUrl
    ? await createHttpProjectSyncRepository({
        baseUrl,
        projectId: stateProjectId(state),
        token,
      }).read()
    : null;
  const remoteMarkdown = baseUrl
    ? (remoteSnapshot?.markdown ?? null)
    : await readOptional(remotePath);
  const remoteHash =
    remoteSnapshot?.hash ?? (remoteMarkdown ? hash(remoteMarkdown) : null);
  const syncState = classifyProjectSyncState({
    hasProject,
    hasMetadata,
    localHash,
    remoteHash,
  });
  const result = {
    ok: hasProject,
    projectPath,
    metadataPath,
    remotePath,
    remoteKind: baseUrl ? "hosted-http" : "local-file",
    state: syncState,
    localHash,
    remoteHash,
  };

  if (options.json) {
    printJson(result);
  } else if (!hasProject) {
    console.log("No project.md found. Run buffalo init to create one.");
  } else {
    console.log(`project.md: ${result.state}`);
  }

  return hasProject ? 0 : 1;
}

async function listFiles(root: string, maxDepth = 3): Promise<string[]> {
  const output: string[] = [];

  async function visit(directory: string, depth: number): Promise<void> {
    if (depth > maxDepth) {
      return;
    }

    const entries = await readdir(directory, { withFileTypes: true });

    for (const entry of entries) {
      if (
        entry.name === "node_modules" ||
        entry.name === ".git" ||
        entry.name === ".buffalo"
      ) {
        continue;
      }

      const fullPath = join(directory, entry.name);

      if (entry.isDirectory()) {
        await visit(fullPath, depth + 1);
      } else {
        output.push(fullPath);
      }
    }
  }

  await visit(root, 0);
  return output;
}

interface CaptureProposal {
  id: string;
  kind: "milestone" | "evidence";
  title: string;
  source: string;
  confidence: number;
  reason?: string;
}

function acceptedProposalIds(
  value: string | undefined,
  proposals: CaptureProposal[],
): Set<string> {
  if (!value) {
    return new Set();
  }

  if (value.trim().toLowerCase() === "all") {
    return new Set(proposals.map((proposal) => proposal.id));
  }

  return new Set(
    value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

async function applyCaptureProposals(
  proposals: CaptureProposal[],
  accept: string | undefined,
): Promise<{
  applied: CaptureProposal[];
  filePath?: string;
}> {
  const accepted = acceptedProposalIds(accept, proposals);

  if (!accepted.size) {
    return { applied: [] };
  }

  const { inputPath, markdown } = await readProjectMarkdown();
  let nextMarkdown = markdown;
  const applied: CaptureProposal[] = [];

  for (const proposal of proposals) {
    if (!accepted.has(proposal.id)) {
      continue;
    }

    if (proposal.kind === "milestone") {
      nextMarkdown = appendMilestoneMarkdown(nextMarkdown, {
        title: proposal.title,
        note: `Source: ${proposal.source}`,
        date: localDateString(),
      });
    } else {
      nextMarkdown = appendEvidenceMarkdown(nextMarkdown, {
        source: proposal.source,
        caption:
          proposal.title === proposal.source ||
          proposal.title === basename(proposal.source)
            ? undefined
            : proposal.title,
      });
    }

    applied.push(proposal);
  }

  if (applied.length) {
    await writeFile(inputPath, nextMarkdown, "utf8");
    await updateLocalHash(nextMarkdown);
  }

  return {
    applied,
    filePath: inputPath,
  };
}

export async function captureProject(options: CliOptions): Promise<number> {
  const root = process.cwd();
  const requestedDays = options.days ?? 7;
  const days =
    Number.isFinite(requestedDays) && requestedDays > 0 ? requestedDays : 7;
  const proposals: CaptureProposal[] = [];

  try {
    const { stdout } = await execFileAsync(
      "git",
      [
        "log",
        `--since=${days} days ago`,
        "--pretty=format:%h %s",
        "--max-count=8",
      ],
      { cwd: root },
    );

    for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
      proposals.push({
        id: `git-${proposals.filter((proposal) => proposal.kind === "milestone").length + 1}`,
        kind: "milestone",
        title: line,
        source: "git log",
        confidence: 0.78,
      });
    }
  } catch {
    // Git history is optional; capture remains useful in plain folders.
  }

  try {
    const { stdout } = await execFileAsync("git", ["status", "--short"], {
      cwd: root,
    });

    for (const line of stdout.split(/\r?\n/).filter(Boolean).slice(0, 12)) {
      const filePath = line.slice(3).trim();

      if (!filePath || filePath.startsWith(".buffalo/")) {
        continue;
      }

      proposals.push({
        id: `modified-${proposals.filter((proposal) => proposal.id.startsWith("modified-")).length + 1}`,
        kind: "evidence",
        title: `Recently changed file: ${filePath}`,
        source: filePath,
        confidence: 0.55,
        reason: "The file has local changes that may document recent work.",
      });
    }
  } catch {
    // Plain folders can still be scanned without git status.
  }

  const files = await listFiles(root);
  const interestingFiles = files.filter((filePath) => {
    const name = basename(filePath).toLowerCase();

    return (
      name === "readme.md" ||
      /\.(png|jpg|jpeg|webp|gif|pdf|mov|mp4)$/i.test(name) ||
      name.includes("demo") ||
      name.includes("screenshot")
    );
  });

  for (const filePath of interestingFiles.slice(0, 12)) {
    proposals.push({
      id: `file-${proposals.filter((proposal) => proposal.kind === "evidence").length + 1}`,
      kind: "evidence",
      title: basename(filePath),
      source: relative(root, filePath),
      confidence: /\.(png|jpg|jpeg|webp|gif|pdf)$/i.test(filePath)
        ? 0.82
        : 0.58,
      reason: "The file looks inspectable as project evidence.",
    });
  }

  const textFiles = files.filter((filePath) =>
    /\.(md|mdx|txt|csv|json|ts|tsx|js|jsx|py|ipynb)$/i.test(filePath),
  );
  const metricPattern =
    /\b(\d+(?:\.\d+)?\s?(?:%|percent|users?|students?|customers?|signups?|downloads?|views?|clicks?|hours?|days?|ms|seconds?|minutes?|dollars?|\$|x)\b)/gi;

  for (const filePath of textFiles.slice(0, 30)) {
    try {
      const text = await readFile(filePath, "utf8");
      const matches = [...text.matchAll(metricPattern)]
        .map((match) => match[0])
        .slice(0, 3);

      if (!matches.length) {
        continue;
      }

      proposals.push({
        id: `metric-${proposals.filter((proposal) => proposal.id.startsWith("metric-")).length + 1}`,
        kind: "evidence",
        title: `Metric mention: ${matches.join(", ")}`,
        source: relative(root, filePath),
        confidence: 0.64,
        reason:
          "The file mentions measurable outcomes that may strengthen the project page.",
      });
    } catch {
      // Ignore files that cannot be read as text.
    }
  }

  const application = await applyCaptureProposals(proposals, options.accept);
  const unknownAccepted = [
    ...acceptedProposalIds(options.accept, proposals),
  ].filter((id) => !proposals.some((proposal) => proposal.id === id));
  const result = {
    ok: true,
    days,
    proposals,
    applied: application.applied,
    rejected: proposals.filter(
      (proposal) =>
        options.accept &&
        !application.applied.some((item) => item.id === proposal.id),
    ),
    unknownAccepted,
    changed: application.applied.length > 0,
    filePath: application.filePath,
    message: application.applied.length
      ? "Applied selected capture proposals."
      : "Capture only proposes additions; pass --accept with proposal IDs to edit project.md.",
  };

  if (options.json) {
    printJson(result);
  } else {
    console.log(result.message);
    for (const proposal of proposals) {
      console.log(`- ${proposal.kind}: ${proposal.title} (${proposal.source})`);
    }
    if (application.applied.length) {
      console.log(`Applied ${application.applied.length} proposal(s).`);
    }
  }

  return unknownAccepted.length ? 1 : 0;
}

export async function examplesCommand(
  type: string | undefined,
  options: CliOptions,
): Promise<number> {
  const templateType = type as ProjectTemplateType | undefined;

  if (!templateType || !projectTemplateTypes.includes(templateType)) {
    const result = {
      ok: false,
      error: `Choose one example type: ${projectTemplateTypes.join(", ")}`,
    };

    printJsonOr(options, result, () => console.error(result.error));
    return 1;
  }

  const examples = examplesForTemplate(templateType);
  const examplesDir = cwdPath(".buffalo", "examples");

  await mkdir(examplesDir, { recursive: true });

  for (const example of examples) {
    await writeFile(
      join(examplesDir, `${example.id}.project.md`),
      example.markdown,
      "utf8",
    );
  }

  const result = {
    ok: true,
    changed: examples.length > 0,
    type: templateType,
    directory: examplesDir,
    examples: examples.map((example) => ({
      id: example.id,
      title: example.title,
      summary: example.summary,
      path: join(examplesDir, `${example.id}.project.md`),
    })),
  };

  if (options.json) {
    printJson(result);
  } else {
    console.log(`Wrote ${examples.length} example(s) to ${examplesDir}`);
    for (const example of result.examples) {
      console.log(`- ${example.id}: ${example.title}`);
    }
  }

  return 0;
}

function simpleLineDiff(
  local: string,
  remote: string,
): Array<{
  type: "same" | "local" | "remote";
  line: string;
}> {
  const localLines = local.split(/\r?\n/);
  const remoteLines = remote.split(/\r?\n/);
  const rows: Array<{ type: "same" | "local" | "remote"; line: string }> = [];
  const max = Math.max(localLines.length, remoteLines.length);

  for (let index = 0; index < max; index += 1) {
    const localLine = localLines[index];
    const remoteLine = remoteLines[index];

    if (localLine === remoteLine) {
      rows.push({ type: "same", line: localLine ?? "" });
    } else {
      if (remoteLine !== undefined) {
        rows.push({ type: "remote", line: remoteLine });
      }
      if (localLine !== undefined) {
        rows.push({ type: "local", line: localLine });
      }
    }
  }

  return rows;
}

export async function diffProject(options: CliOptions): Promise<number> {
  const { inputPath, markdown } = await readProjectMarkdown();
  const state = await readState();
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = hostedBaseUrl(options, config);
  const remotePath = baseUrl ?? resolveRemotePath(options, state);
  const remoteSnapshot = baseUrl
    ? await createHttpProjectSyncRepository({
        baseUrl,
        projectId: stateProjectId(state),
        token,
      }).read()
    : null;
  const remoteMarkdown = baseUrl
    ? (remoteSnapshot?.markdown ?? null)
    : await readOptional(remotePath);

  if (!remoteMarkdown) {
    const result = {
      ok: false,
      filePath: inputPath,
      remotePath,
      error: "No remote mirror exists yet. Run buffalo push to create one.",
    };

    printJsonOr(options, result, () => console.error(result.error));
    return 1;
  }

  const diff = simpleLineDiff(markdown, remoteMarkdown).filter(
    (row) => row.type !== "same",
  );
  const result = {
    ok: true,
    filePath: inputPath,
    remotePath,
    changed: diff.length > 0,
    diff,
  };

  if (options.json) {
    printJson(result);
  } else if (!diff.length) {
    console.log("Local project.md matches the remote mirror.");
  } else {
    for (const row of diff) {
      console.log(`${row.type === "local" ? "+" : "-"} ${row.line}`);
    }
  }

  return diff.length ? 1 : 0;
}

async function createHostedProjectForPush(
  markdown: string,
  baseUrl: string,
  token: string | undefined,
): Promise<string> {
  const project = projectSchema.parse(projectFromMarkdown(markdown));
  const operationId = createHash("sha256")
    .update(
      [
        "buffalo-cli-project",
        cwdPath(),
        project.title,
        project.githubRepoUrl ?? "",
      ].join("\n"),
    )
    .digest("hex");
  const response = await createProjectRequest(
    { baseUrl, token },
    JSON.stringify({
      title: project.title,
      description: project.description || undefined,
      privacy: project.privacy,
      category: project.category,
      primarySkills: (project.primarySkills ?? []).slice(0, 8),
      proofStatements: (project.proofStatements ?? []).slice(0, 4),
      projectUrl: project.projectUrl,
      githubRepoUrl: project.githubRepoUrl,
      coverImageUrl: project.coverImageUrl,
      evidenceBindings: {
        customUrls: project.evidenceBindings?.customUrls ?? [],
      },
    }),
    `mcp:${operationId}`,
  );
  if (!response.ok) {
    throw new Error(
      `Could not create a hosted project (HTTP ${response.status}).`,
    );
  }
  const created = projectResponseSchema.parse(await response.json());
  return created.project.id;
}

export async function pushProject(options: CliOptions): Promise<number> {
  const { inputPath, markdown } = await readProjectMarkdown();
  const state = await readState();
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = hostedBaseUrl(options, config);
  const remotePath = baseUrl ?? resolveRemotePath(options, state);
  let hostedProjectId = state?.projectId;
  let createdHostedProject = false;
  if (baseUrl && !hostedProjectId) {
    hostedProjectId = await createHostedProjectForPush(
      markdown,
      baseUrl,
      token,
    );
    createdHostedProject = true;
  }
  const repository = baseUrl
    ? createHttpProjectSyncRepository({
        baseUrl,
        projectId: hostedProjectId ?? stateProjectId(state),
        token,
      })
    : null;
  const remoteSnapshot = repository ? await repository.read() : null;
  const remoteMarkdown = repository
    ? (remoteSnapshot?.markdown ?? null)
    : await readOptional(remotePath);
  const remoteHash =
    remoteSnapshot?.hash ?? (remoteMarkdown ? hash(remoteMarkdown) : null);
  const lastPulledHash =
    state?.lastPulledHash ??
    (createdHostedProject && remoteSnapshot ? remoteHash : null);

  if (createdHostedProject && hostedProjectId) {
    await writeState({
      projectId: hostedProjectId,
      syncState: "local-only",
      lastPushedHash: null,
      lastPulledHash,
      localHash: hash(markdown),
      remotePath,
      remoteHash,
    });
  }

  const decision = decideProjectPush({
    remoteHash,
    lastPulledHash,
    force: options.force,
  });

  if (!decision.ok) {
    const result = {
      ok: false,
      filePath: inputPath,
      remotePath,
      error: decision.error,
    };

    printJsonOr(options, result, () => console.error(result.error));
    return 1;
  }

  const localHash = hash(markdown);
  const pushed = repository
    ? await repository.write(markdown, {
        force: options.force,
        lastPulledHash,
      })
    : null;

  if (!repository) {
    await mkdir(dirname(remotePath), { recursive: true });
    await writeFile(remotePath, markdown, "utf8");
  }

  const syncedHash = pushed?.hash ?? localHash;
  await writeState({
    projectId: hostedProjectId ?? state?.projectId ?? randomUUID(),
    syncState: "synced",
    lastPushedHash: syncedHash,
    lastPulledHash: syncedHash,
    localHash,
    remotePath,
    remoteHash: syncedHash,
  });

  const result = {
    ok: true,
    changed: true,
    filePath: inputPath,
    remotePath,
    remoteKind: repository ? "hosted-http" : "local-file",
    publicUrl:
      pushed?.url ?? (repository ? remotePath : `file://${remotePath}`),
    asks: pushed?.asks,
  };
  // An ask in the file is only ever a private draft; its owner publishes it on the site.
  const askNotes = pushed?.asks
    ? [
        ...(pushed.asks.drafted > 0
          ? [
              `${pushed.asks.drafted} ask${pushed.asks.drafted === 1 ? "" : "s"} saved as ${pushed.asks.drafted === 1 ? "a draft" : "drafts"}. Publish them on the project page.`,
            ]
          : []),
        ...pushed.asks.skipped.map((note) => `ask skipped: ${note}`),
      ]
    : [];

  if (options.json) {
    printJson(result);
  } else if (repository && pushed?.url) {
    ok("pushed to your work page", [
      `→ live at ${displayUrl(pushed.url)}`,
      ...askNotes,
    ]);
  } else {
    ok("pushed", [remotePath, ...askNotes]);
  }
  return 0;
}

export async function pullProject(options: CliOptions): Promise<number> {
  const projectPath = cwdPath("project.md");
  const localMarkdown = await readOptional(projectPath);
  const state = await readState();
  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = hostedBaseUrl(options, config);
  const remotePath = baseUrl ?? resolveRemotePath(options, state);
  const repository = baseUrl
    ? createHttpProjectSyncRepository({
        baseUrl,
        projectId: stateProjectId(state),
        token,
      })
    : null;
  const remoteSnapshot = repository ? await repository.read() : null;
  const remoteMarkdown = repository
    ? (remoteSnapshot?.markdown ?? null)
    : await readOptional(remotePath);

  if (!remoteMarkdown) {
    const result = {
      ok: false,
      projectPath,
      remotePath,
      error: "No remote mirror exists to pull.",
    };

    printJsonOr(options, result, () => console.error(result.error));
    return 1;
  }

  const decision = decideProjectPull({
    localHash: localMarkdown ? hash(localMarkdown) : null,
    recordedLocalHash: state?.localHash,
    hasLocalProject: Boolean(localMarkdown),
    force: options.force,
  });

  if (!decision.ok) {
    const result = {
      ok: false,
      projectPath,
      remotePath,
      error: decision.error,
    };

    printJsonOr(options, result, () => console.error(result.error));
    return 1;
  }

  await writeFile(projectPath, remoteMarkdown, "utf8");

  const remoteHash = remoteSnapshot?.hash ?? hash(remoteMarkdown);
  await writeState({
    projectId: state?.projectId ?? randomUUID(),
    syncState: "synced",
    lastPushedHash: state?.lastPushedHash ?? null,
    lastPulledHash: remoteHash,
    localHash: remoteHash,
    remotePath,
    remoteHash,
  });

  const result = {
    ok: true,
    changed: true,
    projectPath,
    remotePath,
    remoteKind: repository ? "hosted-http" : "local-file",
  };

  printJsonOr(options, result, () => console.log(`Pulled from ${remotePath}`));
  return 0;
}

export async function previewProject(options: CliOptions): Promise<number> {
  const { inputPath, markdown } = await readProjectMarkdown();
  const project = projectSchema.parse(projectFromMarkdown(markdown));
  const previewPath = cwdPath(".buffalo", "preview.html");
  const { renderProjectPreviewHtml } = await import("@buffalo/ui");
  const html = renderProjectPreviewHtml({ project, markdown });

  await mkdir(dirname(previewPath), { recursive: true });
  await writeFile(previewPath, html, "utf8");

  const result = {
    ok: true,
    filePath: inputPath,
    previewPath,
    url: `file://${previewPath}`,
  };

  if (options.json) {
    printJson(result);
  } else {
    try {
      await execFileAsync("open", [previewPath]);
    } catch {
      // Opening a browser is a convenience; the preview file is still the durable output.
    }
    ok("preview ready", [previewPath]);
  }
  return 0;
}

export async function ciProject(options: CliOptions): Promise<number> {
  const lintExit = await lintProject("project.md", options);

  if (lintExit !== 0) {
    return lintExit;
  }

  if (options.push) {
    return await pushProject(options);
  }

  return 0;
}
