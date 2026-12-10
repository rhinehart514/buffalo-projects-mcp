// Local project intake behind buffalo.draft_project, buffalo.suggest_evidence
// and the buffalo://rubric resource. Pure: no I/O, no hosted calls.
import {
  localDateString,
  projectFromMarkdown,
  projectTemplates,
  projectToMarkdown,
} from "@buffalo/projectmd";
import {
  inferProjectEvidenceType,
  projectSchema,
  type Project,
  type ProjectEvidence,
  type ProjectHintDimension,
  type ProjectTemplateType,
} from "@buffalo/schema";

/** What a reviewer looks for in a project record, served as buffalo://rubric. */
export const densityRubric = [
  {
    id: "clarity",
    label: "Clarity",
    question: "Can a reviewer understand the project quickly?",
    points: 15,
    strength: "Clear summary",
    gap: "Add a specific summary of what was built and why it matters.",
    suggestedFix:
      "Write one sentence explaining what the project does, who it is for, and what you did.",
  },
  {
    id: "evidence",
    label: "Evidence",
    question: "Can someone inspect that the work exists?",
    points: 20,
    strength: "Inspectable source",
    gap: "Add live work, a repository, screenshot, deck, notebook, or doc.",
    suggestedFix:
      "Add the strongest inspectable source: demo, screenshot, repo, doc, file, metric, or project link.",
  },
  {
    id: "outcomes",
    label: "Outcomes",
    question: "Did the work produce a signal or outcome?",
    points: 20,
    strength: "Proof-backed claims",
    gap: "Add proof statements that explain what the project demonstrates.",
    suggestedFix:
      "Add one outcome, even if small: first user, demo shown, feedback received, issue solved, time saved, or lesson learned.",
  },
  {
    id: "skills",
    label: "Skills",
    question: "Are skills backed by evidence?",
    points: 15,
    strength: "Skills tied to evidence",
    gap: "Tie skills to concrete evidence, not just tags.",
    suggestedFix:
      "For each skill, attach a project action or artifact that shows it.",
  },
  {
    id: "specificity",
    label: "Specificity",
    question: "Are claims concrete?",
    points: 10,
    strength: "Project type is legible",
    gap: "Choose a category so reviewers know how to read the work.",
    suggestedFix:
      "Replace broad claims with concrete contribution: what you did, what changed, and how you know.",
  },
  {
    id: "recency",
    label: "Recency",
    question: "Does the work look alive or at least clearly dated?",
    points: 10,
    strength: "Recent work is dated",
    gap: "Add a milestone or update describing what changed most recently.",
    suggestedFix: "Add a milestone describing what changed most recently.",
  },
  {
    id: "recency",
    label: "Recency",
    question: "Does the work look alive or at least clearly dated?",
    points: 10,
    strength: "Recent enough to trust",
    gap: "Update the project so viewers know it is still alive.",
    suggestedFix: "Add a dated milestone or recent artifact.",
  },
] as const satisfies readonly {
  id: ProjectHintDimension;
  label: string;
  question: string;
  points: number;
  strength: string;
  gap: string;
  suggestedFix: string;
}[];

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
  input: SuggestEvidenceInput,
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
