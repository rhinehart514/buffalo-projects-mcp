import { normalizeHostUrl } from "@buffalo/scanner";
import { z } from "zod";

import { existingProjectSignals, findMachineProjects } from "./discovery.js";
import { refreshProjectsInputSchema } from "./schemas.js";

interface SuggestedProjectUpdates {
  description?: string;
  primarySkills?: string[];
  githubRepoUrl?: string;
  evidenceUrls?: string[];
}

export async function refreshProjectSuggestions(
  input: z.infer<typeof refreshProjectsInputSchema>,
) {
  const signals = await existingProjectSignals();
  const { projects } = signals;
  const targetProjects = input.projectId
    ? projects.filter((project) => project.id === input.projectId)
    : projects;
  const inventory = await findMachineProjects(input, signals);
  const candidates = inventory.candidates;
  const matches = targetProjects
    .map((project) => {
      const projectRepo = normalizeHostUrl(project.githubRepoUrl);
      const projectTitle = project.title.trim().toLowerCase();
      const candidate = candidates.find((item) => {
        const candidateRepo = normalizeHostUrl(item.githubRepoUrl);
        return (
          (projectRepo && candidateRepo && projectRepo === candidateRepo) ||
          item.title.trim().toLowerCase() === projectTitle
        );
      });
      if (!candidate) {
        return null;
      }
      const suggestedUpdates: SuggestedProjectUpdates = {};
      if (!project.description?.trim() && candidate.summary) {
        suggestedUpdates["description"] = candidate.summary;
      }
      if (
        (project.primarySkills?.length ?? 0) === 0 &&
        candidate.skills.length
      ) {
        suggestedUpdates["primarySkills"] = candidate.skills;
      }
      if (!project.githubRepoUrl && candidate.githubRepoUrl) {
        suggestedUpdates["githubRepoUrl"] = candidate.githubRepoUrl;
      }
      const existingEvidence = new Set(
        project.evidenceBindings?.customUrls ?? [],
      );
      const newEvidence = candidate.evidenceUrls.filter(
        (url) => !existingEvidence.has(url),
      );
      if (newEvidence.length) {
        suggestedUpdates["evidenceUrls"] = newEvidence;
      }
      return {
        projectId: project.id,
        title: project.title,
        matchedCandidate: {
          sourceKey: candidate.sourceKey,
          localRoot: candidate.localRoot,
          activity: candidate.activity,
          recency: candidate.recency,
        },
        suggestedUpdates,
        suggestedWorkEntry:
          candidate.recency.commitCount > 0
            ? {
                title: `Updated ${project.title}`,
                projectId: project.id,
                note: `${candidate.recency.commitCount} recent commit(s) detected in ${candidate.localRoot}. Confirm what shipped before saving.`,
                visibility: "private",
              }
            : null,
      };
    })
    .filter((match): match is NonNullable<typeof match> => Boolean(match));

  const matchedProjectIds = new Set(matches.map((match) => match.projectId));
  return {
    scannedAt: inventory.scannedAt,
    approval: inventory.approval,
    matches,
    unmatchedProjects: targetProjects
      .filter((project) => !matchedProjectIds.has(project.id))
      .map((project) => ({
        projectId: project.id,
        title: project.title,
        reason: "No matching local candidate found by repo URL or title.",
      })),
    newCandidates: candidates
      .filter((candidate) => !candidate.dedupe)
      .map((candidate) => candidate.addProjectInput),
    nextStep:
      "Review suggestedUpdates and suggestedWorkEntry with the builder before calling buffalo.update_project or buffalo.log_work.",
  };
}
