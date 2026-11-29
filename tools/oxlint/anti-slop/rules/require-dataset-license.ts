import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

function propertyName(property: ESTree.ObjectProperty): string | null {
  if (property.computed) return null;
  if (property.key.type === "Identifier") return property.key.name;
  if (property.key.type === "Literal" && typeof property.key.value === "string") {
    return property.key.value;
  }
  return null;
}

function isDatasetType(property: ESTree.ObjectProperty): boolean {
  return (
    propertyName(property) === "@type" &&
    property.value.type === "Literal" &&
    property.value.value === "Dataset"
  );
}

/** Require a license on every schema.org Dataset node written as an object literal. */
export const requireDatasetLicenseRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require schema.org Dataset structured data to name its license, which Search Console reports as a missing field.",
    },
    messages: {
      missingLicense:
        "This Dataset node has no `license`, which Search Console reports as a missing field. Add `license: JOBS_DATA_LICENSE_URL` or `license: EVENTS_DATA_LICENSE_URL` from `@/lib/jsonLd` directly on this object.",
    },
  },
  createOnce(context) {
    return {
      ObjectExpression(node) {
        const properties = node.properties.filter(
          (property): property is ESTree.ObjectProperty => property.type === "Property",
        );
        if (!properties.some(isDatasetType)) return;
        if (properties.some((property) => propertyName(property) === "license")) return;
        context.report({ node, messageId: "missingLicense" });
      },
    };
  },
});
