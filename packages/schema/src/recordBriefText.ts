import {
  briefSectionsFor,
  type BriefSection,
  type RecordBrief,
  type RecordStage,
} from "./projectRecord";

/**
 * The brief in words: what people read on a project and what agents load
 * through MCP or a context file. One wording, so both read the same notes.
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
  heading: "Where it's going",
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

/** The brief as Markdown for an agent's context: the owners' notes and what moves Stage next. */
export function briefMarkdown(input: BriefTextInput): string {
  const { brief } = input;
  const out: string[] = [
    `# ${input.name}`,
    "",
    `Stage: ${STAGE_WORD[input.stage]}${input.status === "active" ? "" : ` · ${input.status}`}`,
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
        : ["- (not written yet: don't assume)"]),
    );
  }
  if (input.nextStage) {
    const left = input.nextStage.items.filter((item) => !item.done);
    out.push("", `## To ${STAGE_WORD[input.nextStage.to]}`);
    out.push(
      ...(left.length
        ? left.map((item) => `- ${item.label}`)
        : ["- Nothing left"]),
    );
  }
  return out.join("\n");
}
