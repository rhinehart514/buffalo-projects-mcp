import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { projectExamples, projectTemplates } from "@buffalo/projectmd";
import { z } from "zod";

import { profileCardHtml } from "./generated/profile-card-html.js";
import { content, resourceContents } from "./format.js";
import { profileCardResourceUri, buffaloResourceUris } from "./constants.js";
import { buffaloPrompts, readBuffaloResource } from "./resources.js";
import { workSummaryInputSchema, templateTypeSchema } from "./schemas.js";
import { projectRecordEnabled, registerRecordTools } from "./recordTools.js";
import { buffaloTools } from "./tools.js";

// Server-level instructions: surfaced to the connecting agent on initialize.
// Keep the record useful without allowing an agent to silently claim work for
// the builder: reads are ambient context, while writes require approval.
const SERVER_INSTRUCTIONS = [
  "Buffalo Projects can preserve this Builder's private WorkEntry evidence across sessions.",
  "",
  "AT THE START of a coding or work session, call buffalo.list_work (and/or buffalo.get_work_summary) to load what this builder has already shipped. Build on their real history; do not start cold or redo work they've already solved.",
  "",
  "WHEN the Builder explicitly approves recording a shipped unit of work, call buffalo.log_work with a one-line summary of what THEY accomplished (their contribution and judgment, not raw diffs). Each WorkEntry is private activity evidence by default; the Builder chooses what to make public.",
  "",
  "Do not log trivial or in-progress steps, never fabricate work, and always ask for explicit owner approval before calling buffalo.log_work. A WorkEntry records reported activity; it does not prove an external Result.",
].join("\n");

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
  const server = new McpServer(
    {
      name: "buffalo-projects-mcp",
      version: "0.1.0",
    },
    { instructions: SERVER_INSTRUCTIONS },
  );

  for (const registration of Object.values(buffaloTools)) {
    if ("register" in registration && (!registration.localOnly || localTools)) {
      registration.register(server);
    }
  }

  if (options.projectRecord ?? projectRecordEnabled()) {
    registerRecordTools(server, options.stateless ?? false);
  }

  registerAppTool(
    server,
    "buffalo.get_work_summary",
    {
      title: "Get Buffalo work velocity",
      description: buffaloTools["buffalo.get_work_summary"].description,
      inputSchema: workSummaryInputSchema,
      annotations: { readOnlyHint: true },
      _meta: {
        ui: {
          resourceUri: profileCardResourceUri,
          visibility: ["model", "app"],
        },
      },
    },
    async (input) => {
      const velocity = await buffaloTools["buffalo.get_work_summary"].handler(
        workSummaryInputSchema.parse(input ?? {}),
      );
      return {
        ...content(
          velocity,
          `${velocity.totalEntries} work entries across ${velocity.activeDays} active day(s).`,
        ),
        structuredContent: velocity,
      };
    },
  );

  registerAppResource(
    server,
    "buffalo-profile-card",
    profileCardResourceUri,
    {
      title: "Buffalo Projects profile card",
      description:
        "Inline profile card for buffalo.get_work_summary: builder identity, work-velocity heatmap, latest entry, and a link to the public record.",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          // Self-contained view: no external scripts, styles, or network.
          csp: { connectDomains: [], resourceDomains: [] },
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: profileCardResourceUri,
          mimeType: RESOURCE_MIME_TYPE,
          text: profileCardHtml,
        },
      ],
    }),
  );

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
              "Create link-only projects only after I approve specific candidates.",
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
              "Ask before calling buffalo.add_projects, buffalo.log_work, or any hosted write.",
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
