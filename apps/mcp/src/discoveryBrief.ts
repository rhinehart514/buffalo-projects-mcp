import { z } from "zod";

import { accountCapabilityBoundary } from "./constants.js";
import {
  findMachineProjects,
  type DiscoveryDependencies,
  type MachineProjectInventory,
} from "./discovery.js";
import { buildResumeBriefInputSchema } from "./schemas.js";

export function topCounts(values: string[], limit: number): string[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([value]) => value);
}

function audienceFrame(
  audience: z.infer<typeof buildResumeBriefInputSchema>["audience"],
) {
  if (audience === "technical-reviewer") {
    return "technical reviewer";
  }
  if (audience === "investor") {
    return "ecosystem or opportunity reviewer";
  }
  return audience ?? "general";
}

export function buildResumeBriefFromInventory(
  inventory: MachineProjectInventory,
  audienceInput: z.infer<typeof buildResumeBriefInputSchema>["audience"],
) {
  const candidates = inventory.candidates;
  const skills = topCounts(
    candidates.flatMap((candidate) => candidate.skills),
    12,
  );
  const languages = topCounts(
    candidates.flatMap((candidate) => candidate.languages),
    6,
  );
  const totalRecentCommits = candidates.reduce(
    (sum, candidate) => sum + candidate.recency.commitCount,
    0,
  );
  const activeProjects = candidates.filter(
    (candidate) => candidate.recency.commitCount > 0,
  ).length;
  const audience = audienceFrame(audienceInput);
  const strongest = candidates.slice(0, 6);
  const recentWork = [
    ...new Set(strongest.flatMap((candidate) => candidate.recentWork ?? [])),
  ].slice(0, 10);
  const headline =
    skills.length > 0
      ? `Builder shipping ${activeProjects || candidates.length} active project${
          (activeProjects || candidates.length) === 1 ? "" : "s"
        } across ${joinForBrief(skills.slice(0, 4))}.`
      : `Builder with ${candidates.length} local project candidate${
          candidates.length === 1 ? "" : "s"
        } ready to organize.`;
  const profileSummary = [
    headline,
    totalRecentCommits > 0
      ? `Local evidence shows ${totalRecentCommits} recent commit${
          totalRecentCommits === 1 ? "" : "s"
        } across approved roots.`
      : "Local evidence is present, but recent commit activity was not detected in the scan window.",
    `The brief is shaped for a ${audience} and uses synthesized metadata rather than raw source files.`,
  ].join(" ");

  return {
    scannedAt: inventory.scannedAt,
    audience,
    headline,
    profileSummary,
    coreSkills: skills,
    languages,
    recentWork,
    projectHighlights: strongest.map((candidate) => ({
      title: candidate.title,
      summary: candidate.resumeSummary ?? candidate.summary,
      bullets: candidate.resumeBullets ?? [],
      // Synthesis must use actual commits and README evidence.
      recentWork: candidate.recentWork ?? [],
      readmeExcerpt: candidate.localSignals?.readmeExcerpt ?? null,
      evidence: {
        githubRepoUrl: candidate.githubRepoUrl ?? null,
        evidenceUrls: candidate.evidenceUrls,
        recentCommits: candidate.recency.commitCount,
      },
      sourceKey: candidate.sourceKey,
      localRoot: candidate.localRoot,
    })),
    resumeBullets: [
      skills.length ? `Builds with ${joinForBrief(skills.slice(0, 6))}.` : null,
      activeProjects
        ? `Maintains ${activeProjects} recently active project${
            activeProjects === 1 ? "" : "s"
          } across approved local roots.`
        : null,
      totalRecentCommits
        ? `Shows ${totalRecentCommits} recent commit${
            totalRecentCommits === 1 ? "" : "s"
          } of shipping activity.`
        : null,
      strongest.some(
        (candidate) => candidate.githubRepoUrl || candidate.evidenceUrls.length,
      )
        ? "Connects work to inspectable repositories or external evidence."
        : null,
    ].filter((bullet): bullet is string => Boolean(bullet)),
    privacy: {
      scannedRoots: inventory.approval.scannedRoots,
      refusedRoots: inventory.approval.refusedRoots,
      readPolicy:
        "Uses approved roots and bounded project metadata. Does not return raw source files, secrets, environment variables, or absolute local filesystem paths.",
      writePolicy:
        "This tool is read-only. Use buffalo.preview_project_writes before any project creation.",
    },
    capabilityBoundary: accountCapabilityBoundary,
    synthesis: {
      role: "You are turning raw local signal into a builder's resume/proof bullets.",
      instruction:
        "For each project highlight, use recentWork (real commit subjects), readmeExcerpt, and skills to write 3-5 punchy bullets that LEAD with what was built and its outcome/impact. Group related commits into one accomplishment. Do NOT pad with commit counts, alphabetical tech lists, or filler like 'has a test workflow'. Keep each bullet to one concrete, verifiable line. Never invent metrics or claims the signal does not support. Finish with a one-sentence headline of what this builder ships. The `bullets` already on each highlight are a deterministic fallback — replace them with your synthesis.",
      rules: [
        "Accomplishment first: 'Built X that does Y', not 'made N commits'.",
        "Only claims grounded in recentWork / readmeExcerpt / evidence — no fabrication.",
        "One line per bullet; cut generic tech-stack and workflow filler.",
      ],
    },
    nextStep:
      "Synthesize accomplishment-first bullets per the `synthesis` block using each highlight's recentWork + readmeExcerpt, show them to the builder, then use approved projectHighlights to update Buffalo project descriptions or resume copy.",
  };
}

export async function buildResumeBrief(
  input: z.infer<typeof buildResumeBriefInputSchema>,
  dependencies: DiscoveryDependencies = {},
) {
  const findProjects = dependencies.findMachineProjects ?? findMachineProjects;
  const inventory = await findProjects(input);
  return buildResumeBriefFromInventory(inventory, input.audience);
}

function joinForBrief(items: string[]): string {
  if (items.length <= 1) {
    return items[0] ?? "";
  }
  if (items.length === 2) {
    return `${items[0]} and ${items[1]}`;
  }
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}
