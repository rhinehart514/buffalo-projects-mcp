import { inferProjectEvidenceType } from "@buffalo/schema";
import { scoreProjectDensity, type DensityReport } from "@buffalo/density";
import {
  localDateString,
  projectMarkdownLineHint,
  projectFromMarkdown,
  projectTemplates,
  projectToMarkdown,
} from "@buffalo/projectmd";
import {
  projectSchema,
  type Project,
  type ProjectEvidence,
  type ProjectTemplateType,
} from "@buffalo/schema";

export interface DraftProjectInput {
  description: string;
  templateType?: ProjectTemplateType;
  context?: string;
  builderId?: string;
  now?: Date;
}

export interface DraftProjectResult {
  project: Project;
  markdown: string;
  prompts: string[];
}

export interface CheckDensityInput {
  project?: Project;
  markdown?: string;
}

export interface EvidenceSuggestion {
  id: string;
  type: ProjectEvidence["type"];
  source: string;
  caption: string;
  confidence: number;
  reason: string;
}

export interface SuggestEvidenceInput {
  project?: Project;
  markdown?: string;
  context?: string;
}

function compact(value: string | undefined | null): string {
  return value?.replace(/\s+/g, " ").trim() ?? "";
}

function titleFromDescription(description: string): string {
  const firstSentence =
    compact(description).split(/[.!?]/)[0] ?? "Untitled project";
  const words = firstSentence.split(/\s+/).slice(0, 8).join(" ");

  return words || "Untitled project";
}

function extractUrls(value: string): string[] {
  return [...value.matchAll(/https?:\/\/[^\s)]+/g)].map(
    (match) => match[0] ?? "",
  );
}

function projectFromInput(
  input: CheckDensityInput | SuggestEvidenceInput,
): Project {
  if (input.project) {
    return projectSchema.parse(input.project);
  }

  if (input.markdown) {
    return projectSchema.parse(projectFromMarkdown(input.markdown));
  }

  throw new Error("Expected either project or markdown input.");
}

export function draftProject(input: DraftProjectInput): DraftProjectResult {
  const now = input.now ?? new Date();
  const templateType = input.templateType ?? "generic";
  const template = projectTemplates[templateType];
  const description = compact(input.description);
  const context = compact(input.context);
  const title = titleFromDescription(description || context);
  const evidence = extractUrls(`${description} ${context}`).map(
    (source, index) => ({
      id: `evidence-${index + 1}`,
      type: inferProjectEvidenceType(source, "link"),
      source,
      caption: "Source mentioned during intake.",
      createdAt: now,
    }),
  );
  const project = projectSchema.parse({
    id:
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "local-project",
    builderId: input.builderId ?? "local-builder",
    title,
    description:
      description || "Add a direct summary of what this project does.",
    templateType,
    privacy: "private",
    category: template.category,
    proofStatements: [],
    primarySkills: [],
    skillEvidence: [],
    evidence,
    milestones: [
      {
        id: "milestone-1",
        date: localDateString(now),
        title: "Drafted project record",
      },
    ],
    evidenceBindings: {
      customUrls: evidence.map((item) => item.source),
    },
    createdAt: now,
    lastActiveAt: now,
  });

  return {
    project,
    markdown: projectToMarkdown(project),
    prompts: template.prompts,
  };
}

export function checkDensity(input: CheckDensityInput): DensityReport {
  const report = scoreProjectDensity(projectFromInput(input));

  if (!input.markdown) {
    return report;
  }

  const dimensions = report.dimensions.map((dimension) => ({
    ...dimension,
    gaps: dimension.gaps.map((gap) => ({
      ...gap,
      line:
        gap.line ??
        projectMarkdownLineHint(input.markdown ?? "", gap.dimension),
    })),
  }));
  const gapItems = dimensions.flatMap((dimension) => dimension.gaps);

  return {
    ...report,
    dimensions,
    gapItems,
  };
}

export function suggestEvidence(
  input: SuggestEvidenceInput,
): EvidenceSuggestion[] {
  const project = projectFromInput(input);
  const existingSources = new Set(
    [
      project.projectUrl,
      project.githubRepoUrl,
      project.coverImageUrl,
      ...(project.evidence?.map((item) => item.source) ?? []),
    ].filter(Boolean),
  );
  const suggestions: EvidenceSuggestion[] = [];
  const context = input.context ?? input.markdown ?? "";

  for (const source of extractUrls(context)) {
    if (existingSources.has(source)) {
      continue;
    }

    suggestions.push({
      id: `suggestion-${suggestions.length + 1}`,
      type: inferProjectEvidenceType(source, "link"),
      source,
      caption: "Potential evidence found in the provided context.",
      confidence:
        source.includes("github.com") || source.includes("loom.com")
          ? 0.86
          : 0.68,
      reason:
        "The source is an inspectable URL that is not already attached to the project.",
    });
  }

  if (
    !project.githubRepoUrl &&
    /commit|pull request|repository|github/i.test(context)
  ) {
    suggestions.push({
      id: `suggestion-${suggestions.length + 1}`,
      type: "repo",
      source: "current repository",
      caption: "Attach the working repository or relevant pull request.",
      confidence: 0.72,
      reason:
        "The context mentions repo activity but the project has no repository evidence.",
    });
  }

  if (
    (project.milestones?.length ?? 0) === 0 &&
    /finished|shipped|built|launched/i.test(context)
  ) {
    suggestions.push({
      id: `suggestion-${suggestions.length + 1}`,
      type: "metric",
      source: "work-session milestone",
      caption: "Log the completed work as a dated milestone.",
      confidence: 0.62,
      reason:
        "The context includes completion language but the project has no milestones.",
    });
  }

  return suggestions;
}
