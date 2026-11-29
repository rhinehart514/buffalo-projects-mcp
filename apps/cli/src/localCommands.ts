import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { checkDensity } from "@buffalo/core/projects";
import {
  appendEvidenceMarkdown,
  appendMilestoneMarkdown,
  blankMarkdownFromExample,
  createProjectMarkdownTemplate,
  findProjectExample,
  localDateString,
  projectFromMarkdown,
  projectTemplateTypes,
} from "@buffalo/projectmd";
import { projectSchema, type ProjectTemplateType } from "@buffalo/schema";
import type { CliOptions } from "./cliOptions.js";
import { boundedFetch } from "@buffalo/project-client";
import {
  hostedActionError,
  notConnectedError,
  ok,
  printJson,
  printJsonOr,
  printUsageError,
  publicPageUrl,
} from "./cliOutput.js";
import {
  cwdPath,
  exists,
  loginBaseUrl,
  readAuthToken,
  readConfig,
  readProjectMarkdown,
  updateLocalHash,
  writeMetadata,
} from "./cliWorkspace.js";

interface LoggedWorkResponse {
  entry?: { id?: string };
  handle?: string | null;
}

export async function promptForTemplateType(
  fallback: ProjectTemplateType,
  options: CliOptions,
): Promise<ProjectTemplateType> {
  if (options.json || !process.stdin.isTTY || !process.stdout.isTTY) {
    return fallback;
  }

  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    console.log(
      `Choose a project template: ${projectTemplateTypes.join(", ")}`,
    );
    const answer = await prompt.question(`Template (${fallback}): `);
    const value = answer.trim();

    if (projectTemplateTypes.includes(value as ProjectTemplateType)) {
      return value as ProjectTemplateType;
    }

    return fallback;
  } finally {
    prompt.close();
  }
}

export async function initProject(options: CliOptions): Promise<number> {
  const projectPath = cwdPath("project.md");
  const config = await readConfig();

  if ((await exists(projectPath)) && !options.force) {
    const result = {
      ok: true,
      changed: false,
      projectPath,
      message: "project.md already exists; nothing changed.",
    };

    if (options.json) {
      printJson(result);
    } else {
      console.log(result.message);
    }
    return 0;
  }

  const markdown = createProjectMarkdownTemplate({
    templateType:
      options.template ??
      config.defaultTemplate ??
      (await promptForTemplateType("generic", options)),
  });
  const projectId = randomUUID();

  await writeFile(projectPath, markdown, "utf8");
  await writeMetadata(projectId, markdown);

  const result = {
    ok: true,
    changed: true,
    projectPath,
    metadataPath: cwdPath(".buffalo", "state.json"),
    projectId,
  };

  if (options.json) {
    printJson(result);
  } else {
    ok("created project.md", ["next: buffalo lint, then buffalo push"]);
  }
  return 0;
}

export async function newFromExample(options: CliOptions): Promise<number> {
  const exampleId = options.from;

  if (!exampleId) {
    printUsageError(options, "Missing required --from <example-id>.");
    return 1;
  }

  const example = findProjectExample(exampleId);

  if (!example) {
    const result = {
      ok: false,
      error: `Unknown example: ${exampleId}`,
    };

    if (options.json) {
      printJson(result);
    } else {
      console.error(result.error);
    }
    return 1;
  }

  const projectPath = cwdPath("project.md");

  if ((await exists(projectPath)) && !options.force) {
    const result = {
      ok: false,
      projectPath,
      error:
        "project.md already exists. Re-run with --force to replace it deliberately.",
    };

    if (options.json) {
      printJson(result);
    } else {
      console.error(result.error);
    }
    return 1;
  }

  const markdown = blankMarkdownFromExample(example);
  const projectId = randomUUID();

  await writeFile(projectPath, markdown, "utf8");
  await writeMetadata(projectId, markdown);

  const result = {
    ok: true,
    changed: true,
    projectPath,
    projectId,
    from: example.id,
  };

  if (options.json) {
    printJson(result);
  } else {
    ok(`created project.md from ${example.id}`, [
      "next: buffalo lint, then buffalo push",
    ]);
  }
  return 0;
}

export async function lintProject(
  filePath: string | undefined,
  options: CliOptions,
): Promise<number> {
  const { inputPath, markdown } = await readProjectMarkdown(filePath);
  const project = projectSchema.parse(
    projectFromMarkdown(markdown, {
      id: basename(inputPath).replace(/\.md$/i, ""),
    }),
  );
  const report = checkDensity({ project, markdown });
  const result = {
    ok: report.passes,
    filePath: inputPath,
    project,
    report,
  };

  if (options.json) {
    printJson(result);
  } else {
    console.log(`${project.title}`);
    console.log(`Density score: ${report.score}/100`);

    for (const dimension of report.dimensions) {
      console.log(`- ${dimension.label}: ${dimension.status}`);
    }

    if (report.gapItems.length) {
      console.log("\nGaps");
      for (const gap of report.gapItems) {
        console.log(`- ${gap.line ? `line ${gap.line}: ` : ""}${gap.message}`);
      }
    }
  }

  return report.passes ? 0 : 1;
}

export async function addEvidence(
  source: string | undefined,
  options: CliOptions,
): Promise<number> {
  if (!source) {
    printUsageError(options, "Missing evidence file or URL.");
    return 1;
  }

  const { inputPath, markdown } = await readProjectMarkdown();
  const nextMarkdown = appendEvidenceMarkdown(markdown, {
    source,
    caption: options.caption,
    milestoneId: options.milestone,
  });

  await writeFile(inputPath, nextMarkdown, "utf8");
  await updateLocalHash(nextMarkdown);

  const result = {
    ok: true,
    changed: true,
    filePath: inputPath,
    evidence: {
      source,
      caption: options.caption,
      milestoneId: options.milestone,
    },
  };

  printJsonOr(options, result, () => ok("added evidence", [source]));
  return 0;
}

export async function addMilestone(
  title: string | undefined,
  options: CliOptions,
): Promise<number> {
  if (!title) {
    printUsageError(options, "Missing milestone title.");
    return 1;
  }

  const { inputPath, markdown } = await readProjectMarkdown();
  const nextMarkdown = appendMilestoneMarkdown(markdown, {
    title,
    note: options.note,
    date: localDateString(),
  });

  await writeFile(inputPath, nextMarkdown, "utf8");
  await updateLocalHash(nextMarkdown);

  const result = {
    ok: true,
    changed: true,
    filePath: inputPath,
    milestone: {
      title,
      note: options.note,
    },
  };

  printJsonOr(options, result, () => ok("added milestone", [title]));
  return 0;
}

/** Append hosted work with CLI provenance, without changing local project.md. */
export async function logWork(
  title: string,
  options: CliOptions,
): Promise<number> {
  const trimmed = title.trim();
  if (!trimmed) {
    printUsageError(
      options,
      'Missing work entry. Try: buffalo log "shipped the onboarding flow".',
    );
    return 1;
  }

  const config = await readConfig();
  const token = await readAuthToken(config);
  const baseUrl = loginBaseUrl(options, config);
  if (!token) {
    throw notConnectedError(baseUrl);
  }

  const response = await boundedFetch(
    `${baseUrl.replace(/\/+$/g, "")}/api/builder/work-entries`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: trimmed,
        annotation: options.note,
        projectId: options.project,
        source: "cli",
        operationId: randomUUID(),
      }),
    },
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw hostedActionError(
      response,
      "log your work entry",
      baseUrl,
      detail || undefined,
    );
  }

  const data: LoggedWorkResponse = await response.json();
  const result = {
    ok: true,
    logged: { title: trimmed, note: options.note, projectId: options.project },
    entryId: data.entry?.id,
    handle: data.handle ?? null,
  };
  if (options.json) {
    printJson(result);
  } else {
    const details = [trimmed];
    if (data.handle) {
      details.push(`→ live at ${publicPageUrl(baseUrl, data.handle)}`);
    }
    ok("logged to your work page", details);
  }
  return 0;
}
