import {
  isProjectPlaceholder,
  inferProjectEvidenceType,
  type ProjectHintDimension,
} from "@buffalo/schema";
import {
  projectCategorySchema,
  projectTemplateTypeSchema,
  type Project,
  type ProjectCategory,
  type ProjectEvidence,
  type ProjectMilestone,
  type ProjectTemplateType,
  type EvidenceBindings,
  type SkillEvidence,
} from "@buffalo/schema";

export type ProjectMarkdownHintDimension = ProjectHintDimension;
export const projectTemplateTypes = projectTemplateTypeSchema.options;

interface TemplateDefinition {
  label: string;
  category?: ProjectCategory;
  sections: string[];
  prompts: string[];
}

export interface ProjectExample {
  id: string;
  templateType: ProjectTemplateType;
  title: string;
  summary: string;
  markdown: string;
}

export const projectTemplates: Record<ProjectTemplateType, TemplateDefinition> =
  {
    engineering: {
      label: "Engineering",
      category: "software",
      sections: ["Stack", "Architecture notes", "Technical decisions"],
      prompts: [
        "What problem does the software solve, and who uses it?",
        "What did you personally build?",
        "What can someone inspect first: demo, repo, screenshot, or commit?",
      ],
    },
    lab: {
      label: "Lab / research",
      category: "research",
      sections: ["Research question", "Method", "Findings"],
      prompts: [
        "What question did the work investigate?",
        "What method or dataset makes the work credible?",
        "What artifact can someone inspect: poster, paper, notebook, deck, or data?",
      ],
    },
    "business-case": {
      label: "Business case",
      category: "business",
      sections: ["Customer", "Offer", "Signal"],
      prompts: [
        "Who is the customer or stakeholder?",
        "What decision, offer, or operation did you improve?",
        "What signal exists: revenue, orders, reviews, savings, or feedback?",
      ],
    },
    creative: {
      label: "Creative",
      category: "creative",
      sections: ["Concept", "Process", "Final artifact"],
      prompts: [
        "What did you make?",
        "What choices shaped the final artifact?",
        "Where can someone inspect the work?",
      ],
    },
    community: {
      label: "Community",
      category: "community",
      sections: ["Audience", "Partners", "Impact"],
      prompts: [
        "Who participated or benefited?",
        "What did you organize, build, or lead?",
        "What evidence shows participation or impact?",
      ],
    },
    hackathon: {
      label: "Hackathon",
      category: "software",
      sections: ["Problem", "Build", "Demo"],
      prompts: [
        "What did the team build during the event?",
        "What was your contribution?",
        "What demo, repo, slide, or judging feedback survived the weekend?",
      ],
    },
    generic: {
      label: "Generic",
      sections: ["Context", "Contribution", "Outcome"],
      prompts: [
        "What did you build or do?",
        "Why did it matter?",
        "What proof can someone inspect?",
      ],
    },
  };

export const projectExamples: Record<ProjectTemplateType, ProjectExample[]> = {
  engineering: [
    {
      id: "engineering-study-planner",
      templateType: "engineering",
      title: "Study Planner Dashboard",
      summary:
        "A Next.js dashboard that turns course deadlines into a weekly study plan.",
      markdown: [
        "# Study Planner Dashboard",
        "",
        "## Summary",
        "I built a Next.js dashboard for classmates who were missing assignment deadlines because course calendars were spread across three different systems.",
        "",
        "## What this shows",
        "- Built the import flow, deadline normalization, and weekly planning interface.",
        "- Tested the planner with 12 classmates and used their feedback to simplify onboarding.",
        "",
        "## Evidence",
        "- https://github.com/example/study-planner - Repository with import parser and dashboard components.",
        "- screenshots/study-planner-week.png - Screenshot of the weekly planning view.",
        "",
        "## Milestones",
        "- 2026-03-08 - Imported assignments from two course calendar formats.",
        "- 2026-03-22 - Shipped the dashboard to a small class pilot.",
        "",
        "## Skills demonstrated",
        "- React: built the dashboard and onboarding flow.",
        "- Data modeling: normalized assignments from multiple calendar formats.",
        "- User testing: changed onboarding after feedback from classmates.",
        "",
      ].join("\n"),
    },
  ],
  lab: [
    {
      id: "lab-water-quality",
      templateType: "lab",
      title: "Campus Water Quality Study",
      summary:
        "A lab project comparing nitrate levels across campus water collection sites.",
      markdown: [
        "# Campus Water Quality Study",
        "",
        "## Summary",
        "I investigated nitrate levels across five campus water collection sites and built a reproducible notebook for cleaning, plotting, and explaining the results.",
        "",
        "## What this shows",
        "- Designed a repeatable sampling method and documented constraints in the notebook.",
        "- Found one outlier site and wrote up a possible explanation for follow-up testing.",
        "",
        "## Evidence",
        "- notebooks/water-quality-analysis.ipynb - Analysis notebook.",
        "- artifacts/water-quality-poster.pdf - Final poster.",
        "",
        "## Milestones",
        "- 2026-02-15 - Completed first collection pass across all five sites.",
        "- 2026-03-01 - Presented findings in lab section.",
        "",
        "## Skills demonstrated",
        "- Experimental design: planned sampling sites and controls.",
        "- Data analysis: cleaned readings and visualized site differences.",
        "- Scientific communication: turned findings into a poster.",
        "",
      ].join("\n"),
    },
  ],
  "business-case": [
    {
      id: "business-case-campus-cafe",
      templateType: "business-case",
      title: "Campus Cafe Pickup Case",
      summary:
        "A business case for reducing pickup delays at a student-run cafe.",
      markdown: [
        "# Campus Cafe Pickup Case",
        "",
        "## Summary",
        "I analyzed pickup delays at a student-run cafe and proposed an order batching change that could reduce the lunch rush line without adding staff.",
        "",
        "## What this shows",
        "- Mapped the current order flow and identified the handoff bottleneck.",
        "- Estimated a 15 minute reduction in peak backlog using two weeks of order timestamps.",
        "",
        "## Evidence",
        "- artifacts/cafe-pickup-case.pdf - Case write-up and recommendation.",
        "- data/order-timestamps.csv - Anonymized timestamp sample.",
        "",
        "## Milestones",
        "- 2026-04-05 - Interviewed three shift leads about the lunch rush.",
        "- 2026-04-18 - Delivered recommendation deck to the cafe manager.",
        "",
        "## Skills demonstrated",
        "- Operations analysis: mapped the pickup workflow and bottlenecks.",
        "- Business communication: wrote a recommendation deck for a manager.",
        "- Quantitative reasoning: used order timestamps to estimate impact.",
        "",
      ].join("\n"),
    },
  ],
  creative: [
    {
      id: "creative-short-film",
      templateType: "creative",
      title: "Dorm Room Short Film",
      summary:
        "A short film made with practical lighting and a three-person crew.",
      markdown: [
        "# Dorm Room Short Film",
        "",
        "## Summary",
        "I wrote, shot, and edited a four-minute short film using practical lighting and a three-person crew in a dorm room.",
        "",
        "## What this shows",
        "- Turned a constrained location into a finished visual story.",
        "- Managed shot planning, sound, and editing across a two-week production cycle.",
        "",
        "## Evidence",
        "- https://example.com/dorm-room-short - Final cut.",
        "- artifacts/shot-list.pdf - Shot list and production notes.",
        "",
        "## Milestones",
        "- 2026-01-12 - Locked script and shot list.",
        "- 2026-01-28 - Published final cut for class critique.",
        "",
        "## Skills demonstrated",
        "- Directing: coordinated actors, blocking, and visual tone.",
        "- Editing: cut the final film and mixed dialogue.",
        "- Production planning: built a feasible shoot plan for a small crew.",
        "",
      ].join("\n"),
    },
  ],
  community: [
    {
      id: "community-food-drive",
      templateType: "community",
      title: "Residence Hall Food Drive",
      summary:
        "A community project that coordinated donations across three residence halls.",
      markdown: [
        "# Residence Hall Food Drive",
        "",
        "## Summary",
        "I coordinated a residence hall food drive across three buildings and created the volunteer schedule, donation tracking sheet, and partner handoff process.",
        "",
        "## What this shows",
        "- Recruited 18 volunteers and collected 420 pantry items over nine days.",
        "- Built a tracking process that made partner pickup faster and less error-prone.",
        "",
        "## Evidence",
        "- photos/food-drive-table.jpg - Collection table photo.",
        "- artifacts/donation-tracker.pdf - Donation tracker summary.",
        "",
        "## Milestones",
        "- 2026-02-02 - Confirmed partner pickup requirements.",
        "- 2026-02-14 - Completed final pickup and volunteer debrief.",
        "",
        "## Skills demonstrated",
        "- Community organizing: recruited volunteers and coordinated buildings.",
        "- Operations: created the schedule and handoff checklist.",
        "- Impact tracking: documented items collected and partner pickup.",
        "",
      ].join("\n"),
    },
  ],
  hackathon: [
    {
      id: "hackathon-campus-companion",
      templateType: "hackathon",
      title: "Campus Companion",
      summary:
        "A hackathon app that answers first-year student questions from campus resources.",
      markdown: [
        "# Campus Companion",
        "",
        "## Summary",
        "At a weekend hackathon, my team built a campus resource assistant that answered first-year student questions using a curated set of handbook and advising links.",
        "",
        "## What this shows",
        "- Built the retrieval flow and source citation display during the hackathon.",
        "- Demoed the assistant to judges and placed second in the student life category.",
        "",
        "## Evidence",
        "- https://github.com/example/campus-companion - Hackathon repo.",
        "- artifacts/demo-slides.pdf - Final demo slides.",
        "",
        "## Milestones",
        "- 2026-04-11 - Built working retrieval demo by midnight.",
        "- 2026-04-12 - Presented to judges and collected feedback.",
        "",
        "## Skills demonstrated",
        "- AI workflow: connected campus sources to generated answers with citations.",
        "- Frontend engineering: built the question and answer interface.",
        "- Team execution: shipped a judged demo in one weekend.",
        "",
      ].join("\n"),
    },
  ],
  generic: [
    {
      id: "generic-independent-project",
      templateType: "generic",
      title: "Independent Project Record",
      summary:
        "A general-purpose example for turning messy work into a credible project page.",
      markdown: [
        "# Independent Project Record",
        "",
        "## Summary",
        "I turned a loosely defined independent project into a documented artifact with a clear summary, dated milestones, evidence, and a reviewer-ready ask.",
        "",
        "## What this shows",
        "- Organized scattered work into a project page someone else can inspect.",
        "- Identified the strongest artifact and connected it to the skill the project demonstrates.",
        "",
        "## Evidence",
        "- artifacts/final-artifact.pdf - Final artifact.",
        "",
        "## Milestones",
        "- 2026-03-10 - Collected project notes and evidence.",
        "- 2026-03-17 - Created the first shareable project page.",
        "",
        "## Skills demonstrated",
        "- Project communication: wrote a clear summary and named the next step.",
        "- Reflection: connected work decisions to outcomes.",
        "",
      ].join("\n"),
    },
  ],
};

export function examplesForTemplate(
  type: ProjectTemplateType,
): ProjectExample[] {
  return projectExamples[type] ?? [];
}

export function findProjectExample(
  exampleId: string,
): ProjectExample | undefined {
  return Object.values(projectExamples)
    .flat()
    .find((example) => example.id === exampleId);
}

export function blankMarkdownFromExample(
  example: ProjectExample,
  today?: string,
): string {
  return createProjectMarkdownTemplate({
    templateType: example.templateType,
    title: example.title,
    today,
  });
}

function compact(value: string | undefined | null): string {
  return value?.replace(/\s+/g, " ").trim() ?? "";
}

export function localDateString(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function bullet(value: string): string {
  return `- ${compact(value)}`;
}

function cleanUrl(value: string | undefined | null): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    return new URL(value).toString();
  } catch {
    return undefined;
  }
}

function unique(values: Array<string | undefined>): string[] {
  return [...new Set(values.map(compact).filter(Boolean))];
}

function slugify(value: string): string {
  return compact(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function stripInlineMarkdown(value: string): string {
  return compact(
    value
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"),
  );
}

function headingName(line: string): string | undefined {
  const match = /^(#{1,3})\s+(.+)$/.exec(line.trim());
  return match ? compact(match[2]).toLowerCase() : undefined;
}

function headingLine(markdown: string, names: string[]): number | undefined {
  const normalizedNames = new Set(names.map((name) => name.toLowerCase()));
  const lines = markdown.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const heading = headingName(lines[index] ?? "");

    if (heading && normalizedNames.has(heading)) {
      return index + 1;
    }
  }

  return undefined;
}

export function projectMarkdownLineHint(
  markdown: string,
  dimension: ProjectMarkdownHintDimension,
): number | undefined {
  const hints: Record<ProjectMarkdownHintDimension, string[]> = {
    clarity: ["summary", "project", "one-liner"],
    evidence: ["evidence"],
    specificity: ["summary", "what this shows", "context", "contribution"],
    recency: ["milestones", "timeline"],
    skills: ["skills demonstrated", "skills backed by evidence"],
    outcomes: ["what this shows", "outcomes", "proof"],
  };

  return (
    headingLine(markdown, hints[dimension]) ??
    headingLine(markdown, ["summary"]) ??
    1
  );
}

function collectSections(markdown: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let current = "root";

  for (const line of markdown.split(/\r?\n/)) {
    const heading = headingName(line);
    if (heading) {
      current = heading;
      if (!sections.has(current)) {
        sections.set(current, []);
      }
      continue;
    }

    const lines = sections.get(current) ?? [];
    lines.push(line);
    sections.set(current, lines);
  }

  return sections;
}

function sectionText(sections: Map<string, string[]>, names: string[]): string {
  for (const name of names) {
    const value = sections.get(name)?.map(stripInlineMarkdown).join(" ").trim();
    if (value) {
      return value;
    }
  }

  return "";
}

function sectionBullets(
  sections: Map<string, string[]>,
  names: string[],
): string[] {
  for (const name of names) {
    const lines = sections.get(name) ?? [];
    const bullets = lines
      .map((line) => line.trim())
      .filter((line) => /^[-*]\s+/.test(line))
      .map((line) => stripInlineMarkdown(line.replace(/^[-*]\s+/, "")))
      .filter(Boolean);

    if (bullets.length) {
      return bullets;
    }
  }

  return [];
}

function firstUrl(value: string): string | undefined {
  return value.match(/https?:\/\/[^\s`)]+/)?.[0];
}

function evidenceUrls(sections: Map<string, string[]>): string[] {
  return unique(
    sectionBullets(sections, ["evidence"]).map((line) => firstUrl(line)),
  );
}

function labeledEvidenceUrls(
  sections: Map<string, string[]>,
  label: string,
): string[] {
  const prefix = `${label.toLowerCase()}:`;
  return sectionBullets(sections, ["evidence"]).flatMap((line) => {
    if (!line.toLowerCase().startsWith(prefix)) {
      return [];
    }
    const url = firstUrl(line);
    return url ? [url] : [];
  });
}

function explicitEvidenceUrls(sections: Map<string, string[]>): string[] {
  return sectionBullets(sections, ["evidence"]).flatMap((line) => {
    if (!/^evidence\s+[a-z-]+:/i.test(line)) {
      return [];
    }
    const url = firstUrl(line);
    return url ? [url] : [];
  });
}

function sectionEvidence(sections: Map<string, string[]>): ProjectEvidence[] {
  return sectionBullets(sections, ["evidence"])
    .filter((line) => !isProjectPlaceholder(line))
    .filter((line) => !line.includes("<!-- project-field -->"))
    .map((line, index) => {
      const explicit =
        /^evidence\s+(screenshot|repo|demo|loom|pdf|doc|metric|link|file):\s*(.+)$/i.exec(
          line,
        );
      const content = explicit?.[2] ?? line;
      const url = firstUrl(content);
      const source = url ?? content.split(/\s+—\s+/)[0]?.trim() ?? content;
      const trailingCaption = content
        .split(/\s+—\s+/)
        .slice(1)
        .join(" — ");

      return {
        id: `evidence-${index + 1}`,
        type: explicit
          ? (explicit[1]!.toLowerCase() as ProjectEvidence["type"])
          : inferProjectEvidenceType(source, "file"),
        source,
        caption:
          trailingCaption ||
          stripInlineMarkdown(content.replace(source, "")).replace(
            /^[:\s\-\u2014]+/,
            "",
          ),
      };
    })
    .filter((item) => item.source.length > 0);
}

function sectionMilestones(
  sections: Map<string, string[]>,
): ProjectMilestone[] {
  return sectionBullets(sections, ["milestones", "timeline"])
    .filter((line) => !isProjectPlaceholder(line))
    .map((line, index) => {
      const dateMatch = /^(\d{4}-\d{2}-\d{2})\s+[-:]\s+(.+)$/.exec(line);

      const remainder = dateMatch?.[2] ?? line;
      const noteSeparator = remainder.indexOf(": ");
      const milestone: ProjectMilestone = {
        id: `milestone-${index + 1}`,
        date: dateMatch?.[1] ?? "",
        title:
          noteSeparator >= 0
            ? remainder.slice(0, noteSeparator).trim()
            : remainder,
      };
      if (noteSeparator >= 0) {
        milestone.note = remainder.slice(noteSeparator + 2).trim();
      }
      return milestone;
    });
}

function sectionSkillEvidence(
  sections: Map<string, string[]>,
): SkillEvidence[] {
  const lines = [
    ...(sections.get("skills backed by evidence") ?? []),
    ...(sections.get("skills demonstrated") ?? []),
  ];
  const evidence: SkillEvidence[] = [];
  const sourceMarker =
    /\s*<!--\s*skill-evidence-source:(manual|github|milestone|vouch|metric)\s*-->\s*$/i;

  for (const line of lines) {
    const trimmed = line.trim();
    const sourceMatch = sourceMarker.exec(trimmed);
    const source =
      (sourceMatch?.[1]?.toLowerCase() as SkillEvidence["source"]) ?? "manual";
    const withoutSource = trimmed.replace(sourceMarker, "");
    if (!trimmed.startsWith("|")) {
      const bullet = stripInlineMarkdown(withoutSource.replace(/^[-*]\s+/, ""));
      const separator = bullet.indexOf(":");
      if (separator > 0) {
        const skill = bullet.slice(0, separator).trim();
        const proof = bullet.slice(separator + 1).trim();
        if (skill && proof && !isProjectPlaceholder(bullet)) {
          evidence.push({ skill, evidence: proof, source });
        }
      }
      continue;
    }
    if (/^[-|\s]+$/.test(trimmed)) {
      continue;
    }

    const cells = withoutSource
      .split("|")
      .map(stripInlineMarkdown)
      .filter(Boolean);
    const [skill, proof] = cells;

    if (
      !skill ||
      !proof ||
      skill.toLowerCase() === "skill" ||
      proof.toLowerCase() === "evidence"
    ) {
      continue;
    }

    evidence.push({
      skill,
      evidence: proof,
      source,
    });
  }

  return evidence;
}

function inferCategory(markdown: string): ProjectCategory | undefined {
  const lower = markdown.toLowerCase();
  const candidates: Array<[ProjectCategory, string[]]> = [
    ["research", ["research", "lab", "hypothesis", "method"]],
    ["business", ["business", "market", "financial", "case"]],
    ["design", ["design", "figma", "portfolio", "prototype"]],
    ["community", ["community", "nonprofit", "volunteer"]],
    ["ai-workflow", ["ai workflow", "agent", "prompt"]],
    ["software", ["software", "github", "react", "firebase", "app"]],
  ];

  return candidates.find(([, terms]) =>
    terms.some((term) => lower.includes(term)),
  )?.[0];
}

function buffaloMetadataValue(
  markdown: string,
  key: string,
): string | undefined {
  const block = /<!--\s*buffalo([\s\S]*?)buffalo\s*-->/i.exec(markdown)?.[1];

  if (!block) {
    return undefined;
  }

  const line = block
    .split(/\r?\n/)
    .map((value) => value.trim())
    .find((value) => value.toLowerCase().startsWith(`${key.toLowerCase()}:`));

  return line?.split(":").slice(1).join(":").trim() || undefined;
}

function hasBuffaloMetadataKey(markdown: string, key: string): boolean {
  const block = /<!--\s*buffalo([\s\S]*?)buffalo\s*-->/i.exec(markdown)?.[1];
  return Boolean(
    block
      ?.split(/\r?\n/)
      .map((value) => value.trim().toLowerCase())
      .some((value) => value.startsWith(`${key.toLowerCase()}:`)),
  );
}

function withoutBuffaloMetadata(markdown: string): string {
  return markdown.replace(/<!--\s*buffalo[\s\S]*?buffalo\s*-->/gi, "");
}

function evidenceLines(project: Project, href?: string | null): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];

  const addLine = (label: string, value: string | undefined | null) => {
    const cleaned = cleanUrl(value);
    if (!cleaned || seen.has(cleaned)) {
      return;
    }
    seen.add(cleaned);
    lines.push(bullet(`${label}: ${cleaned} <!-- project-field -->`));
  };

  addLine("Live work", project.projectUrl);
  addLine("Repository", project.githubRepoUrl);
  addLine("Visual source", project.coverImageUrl);

  for (const url of unique(project.evidenceBindings?.customUrls ?? [])) {
    addLine("Supporting source", url);
  }

  for (const item of project.evidence ?? []) {
    const source = compact(item.source);
    if (!source) {
      continue;
    }
    lines.push(
      bullet(
        `Evidence ${item.type}: ${source}${item.caption ? ` — ${compact(item.caption)}` : ""}`,
      ),
    );
  }

  addLine("Buffalo project page", href);

  return lines;
}

export function projectMdFileName(
  project: Pick<Project, "id" | "slug" | "title">,
): string {
  const slug = slugify(project.slug || project.title || project.id);

  return `${slug || "project-page"}.project.md`;
}

export interface ParseProjectMarkdownOptions {
  id?: string;
  builderId?: string;
  now?: Date;
}

export function projectFromMarkdown(
  markdown: string,
  options: ParseProjectMarkdownOptions = {},
): Project {
  const contentMarkdown = withoutBuffaloMetadata(markdown);
  const sections = collectSections(contentMarkdown);
  const root = sections.get("root") ?? [];
  const h1 = contentMarkdown.match(/^#\s+(.+)$/m)?.[1];
  const projectLine =
    sectionText(sections, ["project"]) ||
    root.map(stripInlineMarkdown).find((line) => line.length > 0);
  const parsedTitle =
    stripInlineMarkdown(projectLine || h1 || "Untitled project").split(
      " — ",
    )[0] ?? "Untitled project";
  const title = compact(parsedTitle) || "Untitled project";
  const proofStatements = sectionBullets(sections, [
    "what this shows",
    "proof",
    "outcomes",
  ]).filter((value) => !isProjectPlaceholder(value));
  const primarySkills = sectionBullets(sections, [
    "skills demonstrated",
    "skills backed by evidence",
  ])
    .filter((value) => !isProjectPlaceholder(value))
    .filter((value) => !value.includes(":"))
    .map((line) => line.split(/[|:]/)[0]?.trim() ?? line);
  const skillEvidence = sectionSkillEvidence(sections);
  const urls = evidenceUrls(sections);
  const evidence = sectionEvidence(sections);
  const milestones = sectionMilestones(sections);
  const githubRepoUrl =
    labeledEvidenceUrls(sections, "project repository")[0] ??
    labeledEvidenceUrls(sections, "repository")[0] ??
    urls.find((url) => url.includes("github.com"));
  const projectUrl =
    labeledEvidenceUrls(sections, "project url")[0] ??
    labeledEvidenceUrls(sections, "live work")[0] ??
    urls.find(
      (url) =>
        !url.includes("github.com") &&
        !labeledEvidenceUrls(sections, "project cover").includes(url) &&
        !labeledEvidenceUrls(sections, "visual source").includes(url) &&
        !labeledEvidenceUrls(sections, "project supporting source").includes(
          url,
        ) &&
        !labeledEvidenceUrls(sections, "supporting source").includes(url) &&
        !explicitEvidenceUrls(sections).includes(url) &&
        !labeledEvidenceUrls(sections, "buffalo project page").includes(url),
    );
  const coverImageUrl =
    labeledEvidenceUrls(sections, "project cover")[0] ??
    labeledEvidenceUrls(sections, "visual source")[0];
  const parsedTemplateType = projectTemplateTypeSchema.safeParse(
    buffaloMetadataValue(markdown, "template"),
  );
  const parsedCategory = projectCategorySchema.safeParse(
    buffaloMetadataValue(markdown, "category"),
  );
  const category = parsedCategory.success
    ? parsedCategory.data
    : hasBuffaloMetadataKey(markdown, "category")
      ? undefined
      : inferCategory(contentMarkdown);
  const now = options.now ?? new Date();
  const parsedDescription =
    sectionText(sections, ["summary", "one-liner"]) ||
    sectionText(sections, ["profile headline"]);

  const githubBinding = buffaloMetadataValue(markdown, "github-binding");
  const evidenceBindings: EvidenceBindings = {
    customUrls: unique([
      ...labeledEvidenceUrls(sections, "project supporting source"),
      ...labeledEvidenceUrls(sections, "supporting source"),
      ...urls.filter(
        (url) =>
          url !== projectUrl &&
          url !== githubRepoUrl &&
          url !== coverImageUrl &&
          !explicitEvidenceUrls(sections).includes(url) &&
          !labeledEvidenceUrls(sections, "buffalo project page").includes(url),
      ),
    ]),
  };
  if (githubBinding) evidenceBindings.githubRepo = githubBinding;

  return {
    id: options.id ?? (slugify(title) || "local-project"),
    builderId: options.builderId ?? "local-builder",
    slug: slugify(title),
    title,
    description: isProjectPlaceholder(parsedDescription)
      ? ""
      : parsedDescription,
    templateType: parsedTemplateType.success
      ? parsedTemplateType.data
      : undefined,
    privacy: "private",
    category: category ? projectCategorySchema.parse(category) : undefined,
    primarySkills: unique([
      ...primarySkills,
      ...skillEvidence.map((item) => item.skill),
    ]),
    proofStatements,
    skillEvidence,
    projectUrl,
    githubRepoUrl,
    coverImageUrl,
    order: 0,
    evidence,
    milestones,
    evidenceBindings,
    createdAt: now,
    lastActiveAt: now,
  };
}

export function projectToMarkdown(
  project: Project,
  href?: string | null,
): string {
  const evidence = evidenceLines(project, href);
  const skills = unique([
    ...(project.skillEvidence ?? []).map(
      (item) =>
        `${item.skill}: ${item.evidence}${
          item.source && item.source !== "manual"
            ? ` <!-- skill-evidence-source:${item.source} -->`
            : ""
        }`,
    ),
    ...(project.primarySkills ?? []),
  ]);

  return [
    `# ${compact(project.title) || "Project page"}`,
    "",
    "## Summary",
    compact(project.description) ||
      "Add a direct summary of what this project does.",
    "",
    "## What this shows",
    ...(project.proofStatements?.length
      ? project.proofStatements.map(bullet)
      : [bullet("Add one statement explaining what this project shows.")]),
    "",
    "## Evidence",
    ...(evidence.length
      ? evidence
      : [bullet("Add a demo, repo, screenshot, doc, or metric.")]),
    "",
    "## Milestones",
    ...(project.milestones?.length
      ? project.milestones.map((item) =>
          bullet(
            `${item.date} - ${item.title}${item.note ? `: ${item.note}` : ""}`,
          ),
        )
      : [bullet("Add the latest dated update.")]),
    "",
    "## Skills demonstrated",
    ...(skills.length
      ? skills.map(bullet)
      : [bullet("Add skills backed by evidence.")]),
    "",
    "<!-- buffalo",
    project.templateType ? `template: ${project.templateType}` : "template:",
    project.category ? `category: ${project.category}` : "category:",
    project.evidenceBindings?.githubRepo
      ? `github-binding: ${project.evidenceBindings.githubRepo}`
      : "github-binding:",
    "schema: project.md/v0.1",
    "buffalo -->",
    "",
  ].join("\n");
}

/** An ask a project.md names. It is only a draft: the owner approves it on the site. */
export interface ProjectMarkdownAsk {
  kind: "need" | "offer";
  title: string;
  text: string;
  reach: string | null;
}

const ASK_TITLE_LIMIT = 80;

function titleFromWords(text: string): string {
  if (text.length <= ASK_TITLE_LIMIT) {
    return text;
  }
  const cut = text.slice(0, ASK_TITLE_LIMIT);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trim();
}

/**
 * The asks a project.md carries, in the owner's words. Each is a
 * `### Need: title` or `### Offer: title` heading, then its words, and an
 * optional `Reach:` line for who it hopes to reach. An older file's single
 * "Current ask" section becomes one need, titled by its first words.
 */
export function projectAsksFromMarkdown(
  markdown: string,
): ProjectMarkdownAsk[] {
  interface Block {
    kind: "need" | "offer";
    title: string | null;
    lines: string[];
  }
  const blocks: Block[] = [];
  let current: Block | null = null;
  for (const raw of withoutBuffaloMetadata(markdown).split(/\r?\n/)) {
    const line = raw.trim();
    const heading = headingName(line);
    const ask = /^#{3}\s+(need|offer):\s*(.+)$/i.exec(line);
    if (ask?.[1] && ask[2]) {
      current = {
        kind: ask[1].toLowerCase() === "offer" ? "offer" : "need",
        title: compact(stripInlineMarkdown(ask[2])),
        lines: [],
      };
      blocks.push(current);
    } else if (heading !== undefined) {
      current =
        heading === "current ask"
          ? { kind: "need", title: null, lines: [] }
          : null;
      if (current) {
        blocks.push(current);
      }
    } else if (current && line) {
      current.lines.push(line);
    }
  }
  return blocks.flatMap((block) => {
    const reach = block.lines
      .map((line) => /^reach:\s*(.+)$/i.exec(line)?.[1])
      .find((value) => value !== undefined);
    const text = compact(
      stripInlineMarkdown(
        block.lines.filter((line) => !/^reach:/i.test(line)).join(" "),
      ),
    );
    const title = block.title ?? titleFromWords(text);
    return title && text && !isProjectPlaceholder(text)
      ? [
          {
            kind: block.kind,
            title,
            text,
            reach: reach ? compact(stripInlineMarkdown(reach)) : null,
          },
        ]
      : [];
  });
}

export interface CreateProjectMarkdownOptions {
  templateType?: ProjectTemplateType;
  title?: string;
  today?: string;
}

export function createProjectMarkdownTemplate(
  options: CreateProjectMarkdownOptions = {},
): string {
  const templateType = options.templateType ?? "generic";
  const template = projectTemplates[templateType];
  const today = options.today ?? localDateString();

  return [
    `# ${compact(options.title) || "Untitled project"}`,
    "",
    "## Summary",
    `Write one sentence explaining what this ${template.label.toLowerCase()} project does, who it is for, and what you did.`,
    "",
    "## What this shows",
    "- Add one concrete contribution this project demonstrates.",
    "- Add one outcome, decision, or learning signal.",
    "",
    "## Evidence",
    "- Add a demo, repo, screenshot, doc, metric, deck, notebook, or other inspectable source.",
    "",
    "## Milestones",
    `- ${today} - Created project record.`,
    "",
    "## Skills demonstrated",
    "- Skill: concrete action or source that shows it.",
    "",
    ...template.sections.flatMap((section) => [
      `## ${section}`,
      "- Add the strongest specific detail.",
      "",
    ]),
    "<!-- buffalo",
    `template: ${templateType}`,
    template.category ? `category: ${template.category}` : "category:",
    "schema: project.md/v0.1",
    "prompts:",
    ...template.prompts.map((prompt) => `- ${prompt}`),
    "buffalo -->",
    "",
  ].join("\n");
}

export function appendMilestoneMarkdown(
  markdown: string,
  milestone: Omit<ProjectMilestone, "id">,
): string {
  const line = bullet(
    `${milestone.date} - ${milestone.title}${milestone.note ? `: ${milestone.note}` : ""}`,
  );

  return appendToSection(markdown, "Milestones", line);
}

export function appendEvidenceMarkdown(
  markdown: string,
  evidence: Pick<ProjectEvidence, "source" | "caption" | "milestoneId">,
): string {
  const caption = compact(evidence.caption);
  const milestone = compact(evidence.milestoneId);
  const suffix = [caption, milestone ? `milestone: ${milestone}` : ""]
    .filter(Boolean)
    .join(" - ");
  const line = bullet(`${evidence.source}${suffix ? ` - ${suffix}` : ""}`);

  return appendToSection(markdown, "Evidence", line);
}

function appendToSection(
  markdown: string,
  section: string,
  line: string,
): string {
  const heading = `## ${section}`;
  const lines = markdown.replace(/\s+$/u, "").split(/\r?\n/);
  const start = lines.findIndex(
    (candidate) => candidate.trim().toLowerCase() === heading.toLowerCase(),
  );

  if (start === -1) {
    return `${lines.join("\n")}\n\n${heading}\n${line}\n`;
  }

  const nextHeading = lines.findIndex(
    (candidate, index) => index > start && /^#{1,3}\s+/.test(candidate.trim()),
  );
  const insertAt = nextHeading === -1 ? lines.length : nextHeading;
  const existingPlaceholder = lines.findIndex(
    (candidate, index) =>
      index > start &&
      index < insertAt &&
      /add (a|one|the|skills|latest)/i.test(candidate),
  );

  if (existingPlaceholder !== -1) {
    lines.splice(existingPlaceholder, 1, line);
  } else {
    lines.splice(insertAt, 0, line);
  }

  return `${lines.join("\n")}\n`;
}
