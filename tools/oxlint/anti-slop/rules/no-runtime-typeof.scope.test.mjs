import assert from "node:assert/strict";
import test from "node:test";
import { lintFixture } from "../../../../scripts/oxlint-fixture.mjs";

function lint(source, allowInTypeGuards) {
  return lintFixture(source, {
    rule: "no-runtime-typeof",
    options: { allowInTypeGuards },
  });
}

test("allows type guards and unshadowed environment probes", () => {
  const diagnostics = lint(
    `
      function isString(value: unknown): value is string {
        return typeof value === "string";
      }

      const server = typeof window === "undefined";
      const fetchAvailable = typeof globalThis.fetch === "function";

      function normalize(value: unknown) {
        return typeof value === "string" ? value : "";
      }

      function guardWithNestedCheck(value: unknown): value is string {
        const nested = () => typeof value === "string";
        return nested();
      }

      function shadowsGlobal(window: unknown) {
        return typeof window === "object";
      }

      void isString;
      void server;
      void fetchAvailable;
      void normalize;
      void guardWithNestedCheck;
      void shadowsGlobal;
    `,
    true,
  );

  assert.deepEqual(
    diagnostics.map(({ labels }) => labels[0].span.line),
    [10, 14, 19],
  );
});

test("reports a type guard when its exemption is disabled", () => {
  const diagnostics = lint(
    `
      function isString(value: unknown): value is string {
        return typeof value === "string";
      }
      void isString;
    `,
    false,
  );

  assert.equal(diagnostics.length, 1);
});

test("allows typed capability negotiation without allowing property narrowing", () => {
  const diagnostics = lint(
    `
      interface ResponseLike {
        body: { getReader?: () => void } | null;
        text?: () => Promise<string>;
        json?: () => Promise<unknown>;
      }

      function negotiateResponse(response: ResponseLike) {
        const body = response.body;
        const streams = body !== null && typeof body.getReader === "function";
        const text = typeof response.text !== "function";
        const json = typeof response["json"] === "function";
        return { streams, text, json };
      }

      interface ReaderLike {
        read?: () => Promise<unknown>;
        cancel?: () => void;
      }

      function negotiateReader(reader: ReaderLike) {
        return (
          typeof reader.read === "function" &&
          typeof reader.cancel === "function"
        );
      }

      interface ChipProps {
        onClick?: () => void;
      }

      function Chip({ onClick }: ChipProps) {
        return typeof onClick === "function";
      }

      function probesUntrustedRecord(record: Record<string, unknown>) {
        const read = record["read"];
        return typeof read === "function";
      }

      function probesThroughAssertion(value: unknown) {
        return typeof (value as { cancel?: unknown }).cancel === "function";
      }

      interface Executable {
        execute?: () => void;
      }

      function probesArbitraryMethod(value: Executable) {
        return typeof value.execute === "function";
      }

      function narrowsMethodRepresentation(response: ResponseLike) {
        return typeof response.text === "string";
      }

      void negotiateResponse;
      void negotiateReader;
      void Chip;
      void probesUntrustedRecord;
      void probesThroughAssertion;
      void probesArbitraryMethod;
      void narrowsMethodRepresentation;
    `,
    true,
  );

  assert.equal(diagnostics.length, 4);
});
