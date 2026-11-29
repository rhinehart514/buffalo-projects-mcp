import { afterEach, describe, expect, it, vi } from "vitest";

import { findMachineProjects } from "./discovery.js";
import { buildResumeBrief } from "./discoveryBrief.js";
import { buildEvidenceGraph } from "./discoveryEvidence.js";

type MachineProjectInventory = Awaited<ReturnType<typeof findMachineProjects>>;

afterEach(() => vi.unstubAllEnvs());

describe("local discovery roots", () => {
  it("never treats an empty configured root as the server working directory", async () => {
    vi.stubEnv("BUFFALO_SCAN_ROOTS", "approved,,other");
    await expect(findMachineProjects({})).rejects.toThrow(
      "non-empty scan roots",
    );
  });
});

const inventory = {
  scannedAt: "2026-01-01T00:00:00.000Z",
  approval: {
    note: "Test inventory",
    scannedRoots: ["approved-root"],
    refusedRoots: [],
    ignoredKeysLoaded: 0,
  },
  candidates: [
    {
      key: "root:example",
      sourceKey: "root:example",
      localRoot: "approved-root/example",
      title: "Example project",
      summary:
        "A project that ships a small workflow for turning local evidence into a shareable record.",
      resumeSummary:
        "Built a small evidence workflow that turns local project signals into a shareable record.",
      resumeBullets: ["Built an evidence workflow."],
      recentWork: ["Shipped evidence graph output"],
      localSignals: {
        manifests: ["package.json"],
        scripts: ["test"],
        sourceFileCount: 3,
        readmeSummary: "An evidence workflow.",
        readmeExcerpt: "An evidence workflow for project records.",
      },
      groupingKind: "repo-root" as const,
      sourcePaths: ["src/index.ts"],
      evidenceUrls: ["https://example.com"],
      githubRepoUrl: "https://github.com/example/example",
      skills: ["TypeScript", "Testing"],
      languages: ["TypeScript"],
      recency: { lastCommitAt: "2025-12-31T00:00:00.000Z", commitCount: 2 },
      activity: 10,
      addProjectInput: {
        title: "Example project",
        description:
          "Built a small evidence workflow that turns local project signals into a shareable record.",
        primarySkills: ["TypeScript", "Testing"],
        githubRepoUrl: "https://github.com/example/example",
        evidenceUrls: ["https://example.com"],
        sourceKey: "root:example",
      },
    },
  ],
  skipped: [],
  preview: {
    count: 1,
    privacy: "link",
    willSend: [
      {
        title: "Example project",
        description:
          "Built a small evidence workflow that turns local project signals into a shareable record.",
        primarySkills: ["TypeScript", "Testing"],
        githubRepoUrl: "https://github.com/example/example",
        evidenceUrls: ["https://example.com"],
        sourceKey: "root:example",
      },
    ],
    willNotSend: [
      "absolute local filesystem paths",
      "file contents",
      "environment variables",
      "secrets or hidden credential folders",
    ],
  },
  nextStep:
    "Show this preview to the builder. Only call buffalo.add_projects for candidates they explicitly approve.",
} satisfies MachineProjectInventory;

describe("discovery inventory reuse", () => {
  it("builds an included resume brief from one inventory and preserves standalone parity", async () => {
    let inventoryReads = 0;
    const findProjects: typeof findMachineProjects = async () => {
      inventoryReads += 1;
      return inventory;
    };
    const input = {
      roots: ["/approved"],
      includeResumeBrief: true,
    };

    const graph = await buildEvidenceGraph(input, {
      findMachineProjects: findProjects,
    });

    expect(inventoryReads).toBe(1);

    let standaloneInventoryReads = 0;
    const standaloneBrief = await buildResumeBrief(input, {
      findMachineProjects: async () => {
        standaloneInventoryReads += 1;
        return inventory;
      },
    });
    expect(standaloneInventoryReads).toBe(1);
    expect(graph.resumeBrief).toEqual(standaloneBrief);
  });
});

describe("discovery never-list identity", () => {
  it("filters a returned scoped key before the candidate cap", async () => {
    const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { scanProjectRoots } = await import("@buffalo/scanner");
    const directory = await mkdtemp(join(tmpdir(), "buffalo-ignore-"));
    try {
      await mkdir(join(directory, "src"));
      await writeFile(
        join(directory, "package.json"),
        JSON.stringify({
          name: "never-list-fixture",
          description: "A real local project",
        }),
      );
      await writeFile(
        join(directory, "src/index.ts"),
        "export const project = true;",
      );
      const signals = {
        existingRepoUrls: [],
        existingTitles: [],
        ignoreKeys: [],
      };
      const first = await scanProjectRoots([directory], {}, signals);
      const key = first.candidates[0]?.key;
      expect(key).toMatch(/^root:[a-f0-9]{12}:/);
      const second = await scanProjectRoots(
        [directory],
        { maxCandidates: 1 },
        { ...signals, ignoreKeys: [key!] },
      );
      expect(second.candidates).toEqual([]);
      expect(second.skipped).toContainEqual({ reason: "never-list", count: 1 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
