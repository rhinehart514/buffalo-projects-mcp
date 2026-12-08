import {
  BOUNDARY_SURFACES,
  boundariesFor,
  briefSectionsFor,
  stageBoundaries,
  type BoundarySetting,
  type BoundarySurface,
  type BriefSection,
  type RecordBrief,
  type RecordStage,
} from "./projectRecord";

/**
 * The brief in words: what people read on a project and what agents load
 * through MCP or a context file. One wording, so both read the same rules.
 */

export const BRIEF_SECTION_WORD: Readonly<Record<BriefSection, string>> = {
  problem: "The problem",
  who: "Who it's for",
  proof: "What would prove it",
  drop: "When we drop it",
  making: "What we're making",
  scope: "In scope",
  out: "Out of scope",
  milestone: "Next milestone",
  users: "Who uses it",
  promise: "What we promise users",
  price: "Price",
  mustNotBreak: "What must not break",
  why: "Why it's paused",
  restart: "What would restart it",
  company: "Company facts",
};

export const BOUNDARY_SURFACE_WORD: Readonly<Record<BoundarySurface, string>> =
  {
    repo: "Repo",
    site: "Site",
    users: "Users and their data",
    money: "Money",
    outreach: "Messages to people",
    public: "Public page",
  };

export const BOUNDARY_SETTING_WORD: Readonly<Record<BoundarySetting, string>> =
  {
    free: "Free",
    undo: "Free, with undo",
    ask: "Ask first",
    never: "Never",
  };

/** What each setting tells an agent to do. */
export const BOUNDARY_SETTING_RULE: Readonly<Record<BoundarySetting, string>> =
  {
    free: "change it",
    undo: "change it if it can be rolled back; record the deploy or release with how to undo it",
    ask: "record a request with a preview link and wait for a person to approve it",
    never: "do not touch it",
  };

export const STAGE_WORD: Readonly<Record<RecordStage, string>> = {
  idea: "Idea",
  building: "Building",
  live: "Live",
  used: "Used",
  paid: "Paid",
};

export interface BriefTextInput {
  readonly name: string;
  readonly line: string;
  readonly status: "active" | "paused" | "archived";
  readonly stage: RecordStage;
  readonly brief: RecordBrief;
  readonly nextStage: {
    readonly to: RecordStage;
    readonly items: readonly {
      readonly label: string;
      readonly done: boolean;
      readonly who: "you" | "agents";
    }[];
  } | null;
}

/** The brief's sections in reading order: this stage's first, then any others written. */
export function briefSectionsInOrder(
  stage: RecordStage,
  status: "active" | "paused" | "archived",
  brief: RecordBrief,
): readonly { section: BriefSection; asked: boolean }[] {
  const asked = briefSectionsFor(stage, status);
  const others = [
    ...new Set(
      brief.lines
        .filter(
          (line) => line.state === "kept" && !asked.includes(line.section),
        )
        .map((line) => line.section),
    ),
  ];
  return [
    ...asked.map((section) => ({ section, asked: true })),
    ...others.map((section) => ({ section, asked: false })),
  ];
}

/** The rules as one table: surface, setting, and whether an owner chose it. */
export function boundaryRows(
  stage: RecordStage,
  status: "active" | "paused" | "archived",
  brief: RecordBrief,
) {
  const now = boundariesFor(stage, status, brief.boundaries);
  const base = stageBoundaries(stage, status);
  return BOUNDARY_SURFACES.map((surface) => ({
    surface,
    setting: now[surface],
    stageDefault: base[surface],
    chosen: status === "active" && brief.boundaries[surface] !== undefined,
  }));
}

/** The brief as Markdown for an agent's context: short, ruled, versioned. */
export function briefMarkdown(input: BriefTextInput): string {
  const { brief } = input;
  const out: string[] = [
    `# ${input.name}`,
    "",
    `Brief v${brief.version} · ${STAGE_WORD[input.stage]}${input.status === "active" ? "" : ` · ${input.status}`}`,
  ];
  if (input.line) {
    out.push("", input.line);
  }
  for (const { section } of briefSectionsInOrder(
    input.stage,
    input.status,
    brief,
  )) {
    const lines = brief.lines.filter(
      (line) => line.state === "kept" && line.section === section,
    );
    out.push("", `## ${BRIEF_SECTION_WORD[section]}`);
    out.push(
      ...(lines.length
        ? lines.map((line) => `- ${line.text}`)
        : ["- (not written yet: propose a line, don't assume)"]),
    );
  }
  out.push("", "## What you may touch");
  for (const row of boundaryRows(input.stage, input.status, brief)) {
    out.push(
      `- ${BOUNDARY_SURFACE_WORD[row.surface]}: ${BOUNDARY_SETTING_WORD[row.setting]}. ${BOUNDARY_SETTING_RULE[row.setting]}.`,
    );
  }
  if (input.nextStage) {
    const left = input.nextStage.items.filter((item) => !item.done);
    out.push("", `## To ${STAGE_WORD[input.nextStage.to]}`);
    out.push(
      ...(left.length
        ? left.map(
            (item) =>
              `- ${item.label}${item.who === "you" ? " (a person writes this)" : ""}`,
          )
        : ["- Nothing left"]),
    );
  }
  out.push(
    "",
    `Send header x-buffalo-brief: ${brief.version} with every write. If the brief changes, writes are refused until you read it again.`,
  );
  return out.join("\n");
}
