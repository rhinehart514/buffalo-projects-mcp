import { describe, expect, it } from "vitest";
import { scanIsPreviewOnly } from "./scanCommands";

describe("scan preview boundary", () => {
  it("keeps JSON scans preview-only without explicit --yes", () => {
    expect(scanIsPreviewOnly({ dryRun: false, json: true, yes: false })).toBe(
      true,
    );
  });

  it("allows JSON writes only with explicit --yes", () => {
    expect(scanIsPreviewOnly({ dryRun: false, json: true, yes: true })).toBe(
      false,
    );
  });

  it("preserves the existing dry-run preview boundary", () => {
    expect(scanIsPreviewOnly({ dryRun: true, json: false, yes: false })).toBe(
      true,
    );
  });
});
