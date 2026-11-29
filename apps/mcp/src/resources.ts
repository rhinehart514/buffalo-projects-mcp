import { buffaloResourceUris, buffaloResources } from "./constants.js";
import { densityRubric } from "@buffalo/density";
import { examplesForTemplate, projectTemplates } from "@buffalo/projectmd";
import { projectJsonSchema } from "@buffalo/schema";

export type BuffaloResource =
  | typeof projectJsonSchema
  | typeof densityRubric
  | (typeof projectTemplates)[keyof typeof projectTemplates]
  | ReturnType<typeof examplesForTemplate>
  | null;

function resourceType(uri: string, template: string): string | null {
  const prefix = template.replace("{type}", "");
  const type = uri.startsWith(prefix) ? uri.slice(prefix.length) : "";
  return type && !type.includes("/") ? type : null;
}

export function readBuffaloResource(uri: string): BuffaloResource {
  if (uri === buffaloResourceUris.project) {
    return buffaloResources[buffaloResourceUris.project];
  }

  if (uri === buffaloResourceUris.rubric) {
    return buffaloResources[buffaloResourceUris.rubric];
  }

  const templateMatch = resourceType(uri, buffaloResourceUris.templates);

  if (templateMatch) {
    const templateType = templateMatch as keyof typeof projectTemplates;

    return (
      buffaloResources[buffaloResourceUris.templates][templateType] ?? null
    );
  }

  const examplesMatch = resourceType(uri, buffaloResourceUris.examples);

  if (examplesMatch) {
    return examplesForTemplate(examplesMatch as keyof typeof projectTemplates);
  }

  return null;
}

export const buffaloPrompts = {
  "buffalo:onboarding":
    "Check buffalo.auth_status first. If hosted tools are not verified, explain that local Project discovery still works and guide the Builder to run buffalo login for CLI or add BUFFALO_TOKEN to the buffalo-projects-mcp config for MCP writes.",
  "buffalo:first-run-inventory":
    "Ask the builder which local roots are approved to scan, run buffalo.find_projects, show the redacted preview, and only create link-only projects they approve.",
  "buffalo:first-work-record":
    "Turn one approved repo into a private Buffalo work-record preview. Scan the repo, summarize what it is, show recent work, source signals, missing evidence/proof gaps, next best proof, and a privacy receipt. Do not save or publish anything until the builder approves a specific hosted write.",
  "buffalo:resume-brief":
    "Build a resume-quality brief from approved local Project metadata. Synthesize strengths, Project highlights, and skills without dumping raw files. This is Builder-side evidence preparation only.",
  "buffalo:evidence-graph":
    "Build the Builder-side evidence graph from approved local metadata. Connect Projects, skills, claims, evidence, and proof gaps without inferring access, eligibility, or external Results.",
  "buffalo:intake":
    "Guide a student from rough notes to a Buffalo project draft. Ask for evidence before polish.",
  "buffalo:post-hackathon":
    "Capture the minimum durable project record after an event: what shipped, who did what, and what proof survived.",
  "buffalo:prep-for-recruiter":
    "Strengthen an existing project for external review by improving clarity, evidence, outcomes, and current ask.",
  "buffalo:weekly-update":
    "Ask what shipped, what changed, what evidence appeared, and what milestone should be logged.",
} as const;
