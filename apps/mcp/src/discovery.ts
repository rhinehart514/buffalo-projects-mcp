import { projectScanSignals } from "@buffalo/project-client";
import {
  candidateToProjectPreview,
  createScanIgnoreClient,
  httpTimeoutMs,
} from "@buffalo/project-client";
import { scanProjectRoots } from "@buffalo/scanner";
import { z } from "zod";

import { hostedProjectRepository, maybeHostedReadConfig } from "./hosted.js";
import { realScanRoot } from "./security.js";
import {
  findProjectsInputSchema,
  previewProjectWritesInputSchema,
} from "./schemas.js";

export async function readRemoteIgnoreKeys(): Promise<string[]> {
  const config = maybeHostedReadConfig();
  return config
    ? createScanIgnoreClient({
        ...config,
        timeoutMs: httpTimeoutMs(process.env["BUFFALO_HTTP_TIMEOUT_MS"]),
      }).read()
    : [];
}

export function projectWritePreview(
  projects: z.infer<typeof previewProjectWritesInputSchema>["projects"],
) {
  return {
    count: projects.length,
    privacy: "link",
    willSend: projects.map((project) => ({
      title: project.title,
      description: project.description ?? "",
      primarySkills: project.primarySkills ?? [],
      githubRepoUrl: project.githubRepoUrl ?? null,
      evidenceUrls: project.evidenceUrls ?? [],
      sourceKey: project.sourceKey ?? null,
    })),
    willNotSend: [
      "absolute local filesystem paths",
      "file contents",
      "environment variables",
      "secrets or hidden credential folders",
    ],
  };
}

export async function existingProjectSignals() {
  try {
    const projects = await hostedProjectRepository().list();
    return { projects, ...projectScanSignals(projects) };
  } catch {
    return { projects: [], existingRepoUrls: [], existingTitles: [] };
  }
}

export async function findMachineProjects(
  input: z.infer<typeof findProjectsInputSchema>,
  signals?: Awaited<ReturnType<typeof existingProjectSignals>>,
) {
  const roots =
    input.roots ??
    process.env["BUFFALO_SCAN_ROOTS"]?.split(",").map((root) => root.trim()) ??
    (process.env["BUFFALO_SCAN_CWD"] ? [process.env["BUFFALO_SCAN_CWD"]] : []);
  if (roots.length === 0 || roots.some((root) => !root.trim())) {
    throw new Error(
      "Provide explicit, non-empty scan roots before scanning local projects.",
    );
  }
  const resolved = roots.map(realScanRoot);
  const refusedRoots = resolved.flatMap((root, index) =>
    root.error
      ? [
          {
            root: `root-${index + 1}`,
            reason: root.error,
          },
        ]
      : [],
  );
  const allowedRoots = resolved
    .filter((root) => !root.error)
    .map((root) => root.path);
  const remoteIgnoreKeys = await readRemoteIgnoreKeys();
  const ignoreKeys = [
    ...new Set([...(input.ignoreKeys ?? []), ...remoteIgnoreKeys]),
  ];
  const { existingRepoUrls, existingTitles } =
    signals ?? (await existingProjectSignals());

  const { candidates: found, skipped } = await scanProjectRoots(
    allowedRoots,
    input,
    {
      existingRepoUrls,
      existingTitles,
      ignoreKeys,
    },
  );
  const capped = found.map((candidate) => ({
    ...candidate,
    addProjectInput: candidateToProjectPreview(candidate),
  }));
  return {
    scannedAt: new Date().toISOString(),
    approval: {
      note: input.roots
        ? "Scanned only the approved roots provided in this call."
        : "Scanned only the roots explicitly configured for local discovery.",
      scannedRoots: allowedRoots.map((_, index) => `root-${index + 1}`),
      refusedRoots,
      ignoredKeysLoaded: ignoreKeys.length,
    },
    candidates: capped,
    skipped,
    preview: projectWritePreview(
      capped.map((candidate) => candidate.addProjectInput),
    ),
    nextStep:
      "Show this preview to the builder. Only call buffalo.add_projects for candidates they explicitly approve.",
  };
}

export type MachineProjectInventory = Awaited<
  ReturnType<typeof findMachineProjects>
>;

export interface DiscoveryDependencies {
  findMachineProjects?: typeof findMachineProjects;
}
