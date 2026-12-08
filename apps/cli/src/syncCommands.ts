import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import {
  appendEvidenceMarkdown,
  appendMilestoneMarkdown,
  examplesForTemplate,
  localDateString,
  projectFromMarkdown,
  projectTemplateTypes,
} from "@buffalo/projectmd";
import { projectSchema, type ProjectTemplateType } from "@buffalo/schema";
import type { CliOptions } from "./cliOptions.js";
import { lintProject } from "./localCommands.js";
import { ok, printJson, printJsonOr } from "./cliOutput.js";
import {
  cwdPath,
  readProjectMarkdown,
  updateLocalHash,
} from "./cliWorkspace.js";

const execFileAsync = promisify(execFile);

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
  return await lintProject("project.md", options);
}
