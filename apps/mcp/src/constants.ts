import { densityRubric } from "@buffalo/density";
import { projectExamples, projectTemplates } from "@buffalo/projectmd";
import { projectJsonSchema } from "@buffalo/schema";

export const buffaloMcpPackage = {
  name: "buffalo-projects-mcp",
  status: "stdio-server",
} as const;

export const profileCardResourceUri = "ui://buffalo-projects/profile-card.html";

export const accountCapabilityBoundary = {
  currentState:
    "Buffalo MCP can read and update owner-controlled Projects and WorkEntries only through the connected Builder account and its existing authority.",
  whatExists:
    "The MCP can inspect approved local roots, prepare Project and evidence views, and perform explicit owner-authorized writes through the hosted account boundary.",
  futureUse:
    "Builder-side evidence does not establish access, eligibility, referrals, external Results, or authority over source-owned Jobs, Events, services, and decisions.",
} as const;

export const buffaloResourceUris = {
  project: "buffalo://schema/project",
  templates: "buffalo://templates/{type}",
  examples: "buffalo://examples/{type}",
  rubric: "buffalo://rubric",
} as const;

export const buffaloResources = {
  [buffaloResourceUris.project]: projectJsonSchema,
  [buffaloResourceUris.templates]: projectTemplates,
  [buffaloResourceUris.examples]: projectExamples,
  [buffaloResourceUris.rubric]: densityRubric,
} as const;
