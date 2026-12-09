import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectExamples, projectTemplates } from "@buffalo/projectmd";
import { z } from "zod";

import { resourceContents } from "./format.js";
import { buffaloResourceUris } from "./constants.js";
import { buffaloPrompts, readBuffaloResource } from "./resources.js";
import { templateTypeSchema } from "./schemas.js";
import { projectRecordEnabled, registerRecordTools } from "./recordTools.js";
import { buffaloTools } from "./tools.js";

// Server-level instructions: surfaced to the connecting agent on initialize.
// Reads are ambient context; writes require the Builder's approval.
function serverInstructions(
  localTools: boolean,
  projectRecord: boolean,
): string {
  return [
    "Buffalo Projects keeps this Builder's projects and what happens on them.",
    "",
    projectRecord
      ? "Start with buffalo.portfolio (every project you can reach, with the projectId the other tools take), then buffalo.project before working on one: its brief says what you may touch."
      : "Start with buffalo.auth_status to see whether you are connected, then buffalo.list_projects.",
    localTools
      ? "Local tools (buffalo.scan_repo, buffalo.find_projects) read only roots the Builder approved. Show their preview before calling buffalo.add_projects, and add only the candidates the Builder picks."
      : "Show buffalo.preview_project_writes before calling buffalo.add_projects, and add only the projects the Builder picks.",
    "",
    "Never fabricate work, and ask before any hosted write.",
  ].join("\n");
}

export function createBuffaloMcpServer(
  options: {
    localTools?: boolean;
    /** Serve the project record tools. Defaults to BUFFALO_PROJECT_RECORD=1. */
    projectRecord?: boolean;
    /** Hosted per-request servers: writes carry their brief version, waits their cursor. */
    stateless?: boolean;
  } = {},
): McpServer {
  const localTools = options.localTools ?? true;
  const projectRecord = options.projectRecord ?? projectRecordEnabled();
  const server = new McpServer(
    {
      name: "buffalo-projects-mcp",
      version: "0.1.0",
    },
    { instructions: serverInstructions(localTools, projectRecord) },
  );

  for (const registration of Object.values(buffaloTools)) {
    if ("register" in registration && (!registration.localOnly || localTools)) {
      registration.register(server);
    }
  }

  if (projectRecord) {
    registerRecordTools(server, options.stateless ?? false);
  }

  server.registerResource(
    "project-schema",
    buffaloResourceUris.project,
    {
      title: "Buffalo project JSON Schema",
      description: "Current Buffalo project data shape.",
      mimeType: "application/json",
    },
    async (uri) => resourceContents(uri.href, readBuffaloResource(uri.href)),
  );

  server.registerResource(
    "density-rubric",
    buffaloResourceUris.rubric,
    {
      title: "Buffalo density rubric",
      description: "Machine-readable density dimensions and suggested fixes.",
      mimeType: "application/json",
    },
    async (uri) => resourceContents(uri.href, readBuffaloResource(uri.href)),
  );

  server.registerResource(
    "project-template",
    new ResourceTemplate(buffaloResourceUris.templates, {
      list: async () => ({
        resources: Object.keys(projectTemplates).map((type) => ({
          name: `template-${type}`,
          uri: `buffalo://templates/${type}`,
          title: `Buffalo ${type} template`,
          mimeType: "application/json",
        })),
      }),
    }),
    {
      title: "Buffalo project template",
      description: "Template definition for a project discipline.",
      mimeType: "application/json",
    },
    async (uri) => resourceContents(uri.href, readBuffaloResource(uri.href)),
  );

  server.registerResource(
    "project-examples",
    new ResourceTemplate(buffaloResourceUris.examples, {
      list: async () => ({
        resources: Object.keys(projectExamples).map((type) => ({
          name: `examples-${type}`,
          uri: `buffalo://examples/${type}`,
          title: `Buffalo ${type} examples`,
          mimeType: "application/json",
        })),
      }),
    }),
    {
      title: "Buffalo project examples",
      description: "Curated high-density example projects for a discipline.",
      mimeType: "application/json",
    },
    async (uri) => resourceContents(uri.href, readBuffaloResource(uri.href)),
  );

  server.registerPrompt(
    "buffalo:first-run-inventory",
    {
      title: "First-run machine inventory",
      description: buffaloPrompts["buffalo:first-run-inventory"],
      argsSchema: {
        roots: z.string().optional(),
      },
    },
    ({ roots }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Help me find existing work on this machine and organize it into Buffalo Projects.",
              roots?.trim()
                ? `Approved roots: ${roots}.`
                : "First ask me which local roots are approved to scan, such as ~/Projects, ~/Developer, or a specific repo.",
              "Run buffalo.find_projects only on approved roots.",
              "Show the redacted preview and what would be sent before creating anything.",
              "Create projects only after I approve specific candidates.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "buffalo:first-work-record",
    {
      title: "First private work record",
      description: buffaloPrompts["buffalo:first-work-record"],
      argsSchema: {
        root: z.string().optional(),
      },
    },
    ({ root }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Use Buffalo to turn this repo into a private work-record preview.",
              root
                ? `Approved root: ${root}.`
                : "First confirm the approved repo/root to scan.",
              "Run buffalo.scan_repo on the approved repo/root.",
              "Then build a concise record: project title, what it is, recent work, evidence/source signals, missing evidence, and next best proof.",
              "Include a privacy receipt: local metadata only, no raw source dump, no secrets, no hosted write by default.",
              "Ask before calling buffalo.add_projects or any hosted write.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "buffalo:resume-brief",
    {
      title: "Buffalo resume brief",
      description: buffaloPrompts["buffalo:resume-brief"],
      argsSchema: {
        roots: z.string().optional(),
        audience: z
          .enum([
            "recruiter",
            "mentor",
            "investor",
            "technical-reviewer",
            "general",
          ])
          .optional(),
      },
    },
    ({ roots, audience }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Help me understand my work well enough to produce resume-quality project/profile copy.",
              roots?.trim()
                ? `Approved roots: ${roots}.`
                : "First ask which local roots are approved to scan.",
              audience
                ? `Audience: ${audience}.`
                : "Pick a general audience unless I specify one.",
              "Run buffalo.build_resume_brief on approved roots.",
              "Synthesize strengths and project highlights; do not dump raw files, secrets, or absolute local paths.",
              "Before saving anything to Buffalo, show me exactly what would be sent.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "buffalo:evidence-graph",
    {
      title: "Buffalo evidence graph",
      description: buffaloPrompts["buffalo:evidence-graph"],
      argsSchema: {
        roots: z.string().optional(),
      },
    },
    ({ roots }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Build my builder-side evidence graph from approved local work metadata.",
              roots?.trim()
                ? `Approved roots: ${roots}.`
                : "First ask which local roots are approved to scan.",
              "Run buffalo.build_evidence_graph on approved roots.",
              "Explain projects, skills, claims, evidence, confidence, and proof gaps.",
              "Do not infer access, eligibility, referrals, or results from Builder-side evidence.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "buffalo:intake",
    {
      title: "Buffalo intake",
      description: buffaloPrompts["buffalo:intake"],
      argsSchema: {
        templateType: templateTypeSchema.optional(),
        notes: z.string().optional(),
      },
    },
    ({ templateType, notes }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Help me draft a Buffalo project page from scratch.",
              templateType
                ? `Template type: ${templateType}.`
                : "Start by choosing the best template type.",
              notes
                ? `Existing notes: ${notes}`
                : "Ask for the minimum details needed before drafting.",
              "Do not publish or attach evidence without explicit confirmation.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "buffalo:post-hackathon",
    {
      title: "Post-hackathon capture",
      description: buffaloPrompts["buffalo:post-hackathon"],
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Capture a hackathon project quickly: what shipped, what I did, what proof exists, and what milestone should be preserved. Keep it forgiving and do not publish.",
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "buffalo:prep-for-recruiter",
    {
      title: "Prep project for recruiter",
      description: buffaloPrompts["buffalo:prep-for-recruiter"],
      argsSchema: {
        projectMarkdown: z.string().optional(),
      },
    },
    ({ projectMarkdown }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Strengthen this Buffalo project for recruiter review.",
              "Focus on clarity, inspectable evidence, outcomes, skills backed by evidence, and a concrete current ask.",
              projectMarkdown
                ? `Project markdown:\n${projectMarkdown}`
                : "Ask me for the current project draft first.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "buffalo:weekly-update",
    {
      title: "Weekly Buffalo update",
      description: buffaloPrompts["buffalo:weekly-update"],
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Help me log a weekly Buffalo project update: what shipped, what changed, what evidence appeared, what is stuck, and what milestone should be added.",
          },
        },
      ],
    }),
  );

  return server;
}
