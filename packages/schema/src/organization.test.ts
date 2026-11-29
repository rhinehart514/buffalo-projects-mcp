import { describe, expect, it } from "vitest";

import {
  organizationGrantSchema,
  organizationRecordSchema,
  organizationUpdateInputSchema,
} from "./organization";

const record = {
  schemaVersion: 1,
  id: "organization:example",
  slug: "example-works",
  displayName: "Example Works",
  aliases: ["Example"],
  identityState: "reviewed",
  lifecycle: "active",
  stewardship: "stewarded",
  canonicalWebsite: "https://example.com",
  authoredDescription: "A maintained description.",
  authoredLinks: [
    { kind: "website", label: "Website", url: "https://example.com" },
  ],
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-02T00:00:00.000Z",
  revision: 2,
} as const;

describe("Organization schemas", () => {
  it("accepts the versioned strict canonical record", () => {
    expect(organizationRecordSchema.parse(record)).toEqual(record);
  });

  it("rejects unknown aggregate fields and unsafe URLs", () => {
    expect(
      organizationRecordSchema.safeParse({ ...record, shareToken: "secret" })
        .success,
    ).toBe(false);
    expect(
      organizationUpdateInputSchema.safeParse({
        canonicalWebsite: "javascript:alert(1)",
      }).success,
    ).toBe(false);
  });

  it("keeps grants resource-scoped and rejects incomplete authority", () => {
    expect(
      organizationGrantSchema.safeParse({
        schemaVersion: 1,
        id: "grant-1",
        organizationId: record.id,
        subjectId: "person-1",
        subjectKind: "person",
        role: "steward",
        issuerId: "owner-1",
        status: "active",
        effectiveAt: "2026-09-01T00:00:00.000Z",
        expiresAt: null,
        revokedAt: null,
        createdAt: "2026-09-01T00:00:00.000Z",
        updatedAt: "2026-09-01T00:00:00.000Z",
        revision: 1,
      }).success,
    ).toBe(true);

    expect(
      organizationGrantSchema.safeParse({
        ...record,
        role: "owner",
      }).success,
    ).toBe(false);
  });
});
