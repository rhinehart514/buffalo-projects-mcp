import assert from "node:assert/strict";
import test from "node:test";
import { lintFixture } from "../../../../scripts/oxlint-fixture.mjs";

function lint(rule, source, extension = "ts") {
  return lintFixture(source, { rule, extension });
}

test("safety comments are required only for dangerous outer assertions", () => {
  const diagnostics = lint(
    "require-safety-comment-for-type-assertion",
    `
interface Person { id: string }
declare const input: unknown;
const named = input as Person;
const finite = input as Record<"primary" | "secondary", string>;
type Dictionary<Key extends PropertyKey> = Record<Key, string>;
const finiteAlias = input as Dictionary<"primary" | "secondary">;
const unsafeAny = input as any;
const structural = input as { id: string };
function generic<T>(value: unknown) { return value as T; }
const broadAlias = input as Dictionary<string>;
const chained = (input as unknown) as Person;
// SAFETY: This fixture deliberately exercises an unsafe escape hatch.
const reviewed = input as never;
`,
  );

  assert.equal(diagnostics.length, 5);
  assert.deepEqual(
    diagnostics.map((diagnostic) => diagnostic.labels[0].span.line),
    [8, 9, 10, 11, 12],
  );
});

test("known-value widening permits finite maps and exact object returns", () => {
  const diagnostics = lint(
    "no-known-value-widening",
    `
type Slot = "primary" | "secondary";
type Dictionary<Key extends PropertyKey> = Record<Key, number>;
const finite: Record<Slot, number> = { primary: 1, secondary: 2 };
const finiteAlias: Dictionary<Slot> = { primary: 1, secondary: 2 };
const broad: Record<string, number> = { primary: 1 };
const broadAlias: Dictionary<string> = { primary: 1 };
const anonymous: { ok: boolean } = { ok: true };
function exactResult(): { ok: boolean } { return { ok: true }; }
function broadResult(): Record<string, number> { return { primary: 1 }; }
const exactArrow = (): { ok: boolean } => ({ ok: true });
const broadArrow = (): Record<string, number> => ({ primary: 1 });
`,
  );

  assert.equal(diagnostics.length, 5);
  assert.deepEqual(
    diagnostics.map((diagnostic) => diagnostic.labels[0].span.line),
    [6, 7, 8, 10, 12],
  );
});

test("shape naming checks declarations but permits the visual shape API", () => {
  const diagnostics = lint(
    "no-shape-in-symbol-names",
    `
interface BuilderShape { id: string }
type ProjectShape = { id: string };
const cohortShape = { id: "one" };
function normalizeShape() { return cohortShape; }
const shape = "circle";
function Badge({ shape }: { shape: string }) { return <span data-shape={shape} />; }
const visual = { shape };
const selected = visual.shape;
const example = <Badge shape="circle" />;
`,
    "tsx",
  );

  assert.equal(diagnostics.length, 4);
  assert.deepEqual(
    diagnostics.map((diagnostic) => diagnostic.labels[0].span.line),
    [2, 3, 4, 5],
  );
});
