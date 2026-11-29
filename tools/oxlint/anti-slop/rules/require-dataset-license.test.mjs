import assert from "node:assert/strict";
import test from "node:test";
import { lintFixture } from "../../../../scripts/oxlint-fixture.mjs";

function lint(source) {
  return lintFixture(source, {
    rule: "require-dataset-license",
    extension: "tsx",
  });
}

test("a Dataset node without a license is reported", () => {
  const diagnostics = lint(`
const LICENSE = "https://creativecommons.org/licenses/by/4.0/";
export const missing = {
  "@type": "Dataset",
  name: "Buffalo and Western New York public events",
  isAccessibleForFree: true,
};
export const nested = {
  "@context": "https://schema.org",
  "@graph": [{ "@type": "Dataset", name: "Posted pay by role" }],
};
export const spreadOnly = { ...{ license: LICENSE }, "@type": "Dataset" };
`);

  assert.equal(diagnostics.length, 3);
  assert.deepEqual(
    diagnostics.map((diagnostic) => diagnostic.labels[0].span.line),
    [3, 10, 12],
  );
  assert.match(diagnostics[0].message, /JOBS_DATA_LICENSE_URL/u);
});

test("licensed Dataset nodes and other schema types pass", () => {
  const diagnostics = lint(`
const LICENSE = "https://creativecommons.org/licenses/by/4.0/";
export const licensed = {
  "@type": "Dataset",
  name: "Buffalo Jobs Data",
  license: LICENSE,
};
export const quotedKey = { "@type": "Dataset", "license": LICENSE };
export const download = { "@type": "DataDownload", encodingFormat: "text/csv" };
export const page = { "@type": "WebPage", name: "Jobs" };
`);

  assert.equal(diagnostics.length, 0);
});
