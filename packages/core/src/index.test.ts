import { describe, expect, it } from "vitest";
import { checkDensity, draftProject, suggestEvidence } from "./projects";
import {
  classifyProjectSyncState,
  decideProjectPull,
  decideProjectPush,
} from "./sync";
import { hostedRequestError } from "../../project-client/src/hosted";

function response(status: number, headers: Record<string, string> = {}) {
  return {
    status,
    headers: { get: (name: string) => headers[name] ?? null },
  };
}

describe("hostedRequestError", () => {
  it("recognizes a firewall response before treating 429 as rate limiting", () => {
    const error = hostedRequestError(
      response(429, { "x-vercel-mitigated": "challenge" }),
      "load projects",
    );

    expect(error.kind).toBe("firewall");
    expect(error.status).toBe(429);
  });

  it("classifies auth and server failures for adapter callers", () => {
    expect(hostedRequestError(response(401), "save work").kind).toBe(
      "unauthorized",
    );
    expect(hostedRequestError(response(503), "save work").kind).toBe("server");
    expect(hostedRequestError(response(429), "save work").kind).toBe(
      "rate_limited",
    );
    expect(hostedRequestError(response(418), "save work").kind).toBe("unknown");
  });
});

describe("project sync decisions", () => {
  it("keeps missing, local-only, remote-only, synced, and diverged distinct", () => {
    expect(
      classifyProjectSyncState({
        hasProject: false,
        hasMetadata: false,
        localHash: null,
        remoteHash: null,
      }),
    ).toBe("missing");
    expect(
      classifyProjectSyncState({
        hasProject: false,
        hasMetadata: false,
        localHash: null,
        remoteHash: "remote",
      }),
    ).toBe("remote-only");
    expect(
      classifyProjectSyncState({
        hasProject: true,
        hasMetadata: false,
        localHash: "local",
        remoteHash: null,
      }),
    ).toBe("untracked");
    expect(
      classifyProjectSyncState({
        hasProject: true,
        hasMetadata: true,
        localHash: "same",
        remoteHash: "same",
      }),
    ).toBe("synced");
    expect(
      classifyProjectSyncState({
        hasProject: true,
        hasMetadata: true,
        localHash: "local",
        remoteHash: "remote",
      }),
    ).toBe("diverged");
  });

  it("requires an explicit force for destructive overwrites", () => {
    expect(
      decideProjectPush({ remoteHash: "new", lastPulledHash: "old" }).ok,
    ).toBe(false);
    expect(
      decideProjectPush({
        remoteHash: "new",
        lastPulledHash: "old",
        force: true,
      }),
    ).toEqual({ ok: true });
    expect(
      decideProjectPull({
        localHash: "changed",
        recordedLocalHash: "known",
        hasLocalProject: true,
      }).ok,
    ).toBe(false);
    expect(
      decideProjectPull({
        localHash: "untracked",
        recordedLocalHash: null,
        hasLocalProject: true,
      }).ok,
    ).toBe(false);
    expect(
      decideProjectPull({
        localHash: "changed",
        recordedLocalHash: "known",
        hasLocalProject: true,
        force: true,
      }),
    ).toEqual({ ok: true });
    expect(
      classifyProjectSyncState({
        hasProject: true,
        hasMetadata: true,
        localHash: "local",
        remoteHash: null,
      }),
    ).toBe("local-only");
  });
});

describe("local project intelligence", () => {
  const now = new Date("2026-08-25T14:30:00.000Z");

  it("drafts a private project with typed evidence and stable intake details", () => {
    const result = draftProject({
      builderId: "builder-1",
      description:
        "Build a neighborhood archive. https://github.com/example/archive https://example.com/walkthrough.pdf",
      context: "Demo https://example.com/screenshot.png",
      now,
    });

    expect(result.project).toMatchObject({
      id: "build-a-neighborhood-archive",
      builderId: "builder-1",
      privacy: "private",
      title: "Build a neighborhood archive",
    });
    expect(result.project.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "repo" }),
        expect.objectContaining({ type: "pdf" }),
        expect.objectContaining({ type: "screenshot" }),
      ]),
    );
    expect(result.project.milestones?.[0]?.date).toBe("2026-08-25");
    expect(result.markdown).toContain("Build a neighborhood archive");
    expect(result.prompts.length).toBeGreaterThan(0);
  });

  it("uses context and safe defaults when intake text is empty", () => {
    const fromContext = draftProject({
      description: "   ",
      context: "A small public workshop! More detail follows.",
      now,
    });
    const empty = draftProject({ description: "", now });

    expect(fromContext.project.title).toBe("A small public workshop");
    expect(fromContext.project.description).toBe(
      "Add a direct summary of what this project does.",
    );
    expect(empty.project.id).toBe("untitled-project");
    expect(empty.project.title).toBe("Untitled project");
  });

  it("scores both project objects and markdown while retaining line hints", () => {
    const draft = draftProject({
      description: "Document a block club oral history",
      now,
    });
    const objectReport = checkDensity({ project: draft.project });
    const markdownReport = checkDensity({ markdown: draft.markdown });

    expect(objectReport.dimensions.length).toBeGreaterThan(0);
    expect(markdownReport.gapItems).toEqual(
      markdownReport.dimensions.flatMap((dimension) => dimension.gaps),
    );
    expect(
      markdownReport.gapItems.every(
        (gap) => gap.line === undefined || gap.line > 0,
      ),
    ).toBe(true);
    expect(() => checkDensity({})).toThrow(
      "Expected either project or markdown input.",
    );
  });

  it("suggests only new inspectable evidence and work implied by context", () => {
    const draft = draftProject({
      description: "Archive field recordings",
      now,
    });
    const suggestions = suggestEvidence({
      project: { ...draft.project, evidence: [], milestones: [] },
      context:
        "Shipped the repository and walkthrough at https://github.com/example/archive https://loom.com/share/demo https://example.com/photo.jpg",
    });

    expect(suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "repo", confidence: 0.86 }),
        expect.objectContaining({ type: "loom", confidence: 0.86 }),
        expect.objectContaining({ type: "screenshot", confidence: 0.68 }),
        expect.objectContaining({
          type: "metric",
          source: "work-session milestone",
        }),
      ]),
    );

    const existingSource = suggestions[0]?.source;
    expect(existingSource).toBeDefined();
    expect(
      suggestEvidence({
        project: {
          ...draft.project,
          githubRepoUrl: existingSource,
          evidence: [],
        },
        context: existingSource,
      }),
    ).toEqual([]);
    expect(() => suggestEvidence({})).toThrow(
      "Expected either project or markdown input.",
    );
  });
});
