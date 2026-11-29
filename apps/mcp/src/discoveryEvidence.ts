import { createHash } from "node:crypto";
import { z } from "zod";

import { accountCapabilityBoundary } from "./constants.js";
import {
  findMachineProjects,
  type DiscoveryDependencies,
} from "./discovery.js";
import { buildResumeBriefFromInventory, topCounts } from "./discoveryBrief.js";
import { buildEvidenceGraphInputSchema } from "./schemas.js";

function evidenceId(value: string): string {
  return `ev_${createHash("sha256").update(value).digest("hex").slice(0, 12)}`;
}

function candidateEvidenceItems(
  candidate: Awaited<
    ReturnType<typeof findMachineProjects>
  >["candidates"][number],
) {
  const items = [];
  if (candidate.githubRepoUrl) {
    items.push({
      id: evidenceId(
        `${candidate.sourceKey}:github:${candidate.githubRepoUrl}`,
      ),
      type: "github-repo",
      label: "GitHub repository",
      url: candidate.githubRepoUrl,
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      public: true,
    });
  }
  for (const url of candidate.evidenceUrls) {
    items.push({
      id: evidenceId(`${candidate.sourceKey}:url:${url}`),
      type: "external-url",
      label: "External evidence link",
      url,
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      public: true,
    });
  }
  if (candidate.recency.commitCount > 0) {
    items.push({
      id: evidenceId(
        `${candidate.sourceKey}:commits:${candidate.recency.commitCount}`,
      ),
      type: "local-git-signal",
      label: `${candidate.recency.commitCount} recent commit${
        candidate.recency.commitCount === 1 ? "" : "s"
      }`,
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      public: false,
    });
  }
  const sourceFileCount = candidate.localSignals?.sourceFileCount ?? 0;
  if (sourceFileCount > 0) {
    items.push({
      id: evidenceId(`${candidate.sourceKey}:source-files:${sourceFileCount}`),
      type: "local-structure-signal",
      label: `${sourceFileCount} source file${sourceFileCount === 1 ? "" : "s"}`,
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      public: false,
    });
  }
  for (const manifest of candidate.localSignals?.manifests ?? []) {
    items.push({
      id: evidenceId(`${candidate.sourceKey}:manifest:${manifest}`),
      type: "local-manifest-signal",
      label: manifest,
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      public: false,
    });
  }
  return items;
}

function confidenceForCandidate(
  candidate: Awaited<
    ReturnType<typeof findMachineProjects>
  >["candidates"][number],
) {
  const publicEvidence =
    (candidate.githubRepoUrl ? 1 : 0) + candidate.evidenceUrls.length;
  const sourceFiles = candidate.localSignals?.sourceFileCount ?? 0;
  if (publicEvidence > 0 && candidate.recency.commitCount >= 5) {
    return "high";
  }
  if (
    publicEvidence > 0 ||
    candidate.recency.commitCount > 0 ||
    sourceFiles >= 5
  ) {
    return "medium";
  }
  return "low";
}

function projectProofGaps(
  candidate: Awaited<
    ReturnType<typeof findMachineProjects>
  >["candidates"][number],
) {
  const gaps: Array<{
    id: string;
    projectTitle: string;
    sourceKey: string;
    severity: "high" | "medium" | "low";
    gapType:
      | "public-evidence"
      | "outcome"
      | "role"
      | "recency"
      | "validation"
      | "summary";
    message: string;
    nextAction: string;
    whyItMatters: string;
  }> = [];
  const hasPublicEvidence =
    Boolean(candidate.githubRepoUrl) || candidate.evidenceUrls.length > 0;
  const summary =
    `${candidate.summary} ${candidate.resumeSummary ?? ""}`.toLowerCase();
  const bullets = (candidate.resumeBullets ?? []).join(" ").toLowerCase();
  const text = `${summary} ${bullets}`;
  const sourceFiles = candidate.localSignals?.sourceFileCount ?? 0;

  if (!hasPublicEvidence) {
    gaps.push({
      id: evidenceId(`${candidate.sourceKey}:gap:public-evidence`),
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      severity: "high",
      gapType: "public-evidence",
      message:
        "This project has local signals but no public proof link attached.",
      nextAction:
        "Add a GitHub repo, live demo, screenshot, write-up, or other inspectable evidence URL before using it externally.",
      whyItMatters:
        "External reviewers need something they can inspect without seeing local files.",
    });
  }

  if (
    !/\b(user|users|customer|customers|student|students|team|teams|saved|grew|launched|shipped|reduced|increased|used by)\b/.test(
      text,
    )
  ) {
    gaps.push({
      id: evidenceId(`${candidate.sourceKey}:gap:outcome`),
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      severity: "medium",
      gapType: "outcome",
      message:
        "The project summary does not clearly state who benefited or what changed.",
      nextAction:
        "Add one outcome sentence: who used it, what improved, what shipped, or what decision it enabled.",
      whyItMatters:
        "Opportunity reviewers can evaluate shipped impact faster when the outcome is explicit.",
    });
  }

  if (
    !/\b(i|my|owned|led|built|designed|implemented|shipped|maintained|created)\b/.test(
      text,
    )
  ) {
    gaps.push({
      id: evidenceId(`${candidate.sourceKey}:gap:role`),
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      severity: "medium",
      gapType: "role",
      message:
        "The builder's specific role is not obvious from the safe summary.",
      nextAction:
        "Add a role line that names what the builder personally owned, built, or decided.",
      whyItMatters:
        "Evidence is stronger when reviewers can separate individual contribution from project context.",
    });
  }

  if (candidate.recency.commitCount === 0 && sourceFiles > 0) {
    gaps.push({
      id: evidenceId(`${candidate.sourceKey}:gap:recency`),
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      severity: "low",
      gapType: "recency",
      message:
        "The scan found project structure but no recent commit activity in the selected window.",
      nextAction:
        "Log a recent work entry or widen the scan window if this project is still active.",
      whyItMatters:
        "Work velocity is clearer when recent activity and milestones are visible.",
    });
  }

  if (hasPublicEvidence && candidate.recency.commitCount > 0) {
    gaps.push({
      id: evidenceId(`${candidate.sourceKey}:gap:validation`),
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      severity: "low",
      gapType: "validation",
      message:
        "This project has evidence; the next credibility layer is validation.",
      nextAction:
        "Ask a mentor, teammate, user, or organizer to vouch for a specific claim after the project is added.",
      whyItMatters:
        "A vouch is what a named person said about the work. It shows as not confirmed.",
    });
  }

  if ((candidate.resumeSummary ?? candidate.summary).length < 80) {
    gaps.push({
      id: evidenceId(`${candidate.sourceKey}:gap:summary`),
      projectTitle: candidate.title,
      sourceKey: candidate.sourceKey,
      severity: "low",
      gapType: "summary",
      message: "The project summary is thin.",
      nextAction:
        "Expand the summary with the problem, shipped artifact, stack, and current status.",
      whyItMatters:
        "A denser summary helps agents and people route attention without guessing.",
    });
  }

  return gaps;
}

export async function buildEvidenceGraph(
  input: z.infer<typeof buildEvidenceGraphInputSchema>,
  dependencies: DiscoveryDependencies = {},
) {
  const findProjects = dependencies.findMachineProjects ?? findMachineProjects;
  const inventory = await findProjects(input);
  const evidence = inventory.candidates.flatMap(candidateEvidenceItems);
  const skills = topCounts(
    inventory.candidates.flatMap((candidate) => candidate.skills),
    30,
  ).map((skill) => {
    const projects = inventory.candidates.filter((candidate) =>
      candidate.skills.includes(skill),
    );
    const evidenceCount = projects
      .flatMap(candidateEvidenceItems)
      .filter((item) => item.public || item.type.includes("local")).length;
    return {
      name: skill,
      projectCount: projects.length,
      evidenceCount,
      confidence: projects.some(
        (project) => confidenceForCandidate(project) === "high",
      )
        ? "high"
        : projects.some(
              (project) => confidenceForCandidate(project) === "medium",
            )
          ? "medium"
          : "low",
      projects: projects.map((project) => ({
        title: project.title,
        sourceKey: project.sourceKey,
      })),
    };
  });
  const projects = inventory.candidates.map((candidate) => {
    const projectEvidence = candidateEvidenceItems(candidate);
    return {
      title: candidate.title,
      sourceKey: candidate.sourceKey,
      localRoot: candidate.localRoot,
      summary: candidate.resumeSummary ?? candidate.summary,
      skills: candidate.skills,
      languages: candidate.languages,
      confidence: confidenceForCandidate(candidate),
      claims: [
        {
          id: evidenceId(`${candidate.sourceKey}:claim:summary`),
          text: candidate.resumeSummary ?? candidate.summary,
          confidence: confidenceForCandidate(candidate),
          evidenceIds: projectEvidence.map((item) => item.id),
        },
        ...candidate.skills.slice(0, 8).map((skill) => ({
          id: evidenceId(`${candidate.sourceKey}:claim:skill:${skill}`),
          text: `Shows ${skill} through ${candidate.title}.`,
          confidence: confidenceForCandidate(candidate),
          evidenceIds: projectEvidence.map((item) => item.id),
        })),
      ],
      evidenceIds: projectEvidence.map((item) => item.id),
      workSignals: {
        recentCommits: candidate.recency.commitCount,
        lastCommitAt: candidate.recency.lastCommitAt,
        sourceFileCount: candidate.localSignals?.sourceFileCount ?? 0,
        manifests: candidate.localSignals?.manifests ?? [],
        scripts: candidate.localSignals?.scripts ?? [],
      },
      publicEvidenceCount: projectEvidence.filter((item) => item.public).length,
    };
  });
  const proofGaps = inventory.candidates.flatMap(projectProofGaps);
  const resumeBrief = input.includeResumeBrief
    ? buildResumeBriefFromInventory(inventory, undefined)
    : undefined;

  return {
    graphVersion: "builder-evidence-graph/v0",
    scannedAt: inventory.scannedAt,
    summary: {
      projectCount: projects.length,
      skillCount: skills.length,
      evidenceCount: evidence.length,
      publicEvidenceCount: evidence.filter((item) => item.public).length,
      proofGapCount: proofGaps.length,
    },
    projects,
    skills,
    evidence,
    proofGaps,
    resumeBrief,
    privacy: {
      scannedRoots: inventory.approval.scannedRoots,
      refusedRoots: inventory.approval.refusedRoots,
      readPolicy:
        "Uses approved roots and bounded project metadata. Does not return raw source files, secrets, environment variables, or absolute local filesystem paths.",
      writePolicy:
        "This tool is read-only. Use buffalo.preview_project_writes and explicit builder approval before creating or updating projects.",
    },
    capabilityBoundary: accountCapabilityBoundary,
    nextStep:
      "Review the graph with the builder, resolve high-severity proof gaps, then add approved projects or work entries.",
  };
}
