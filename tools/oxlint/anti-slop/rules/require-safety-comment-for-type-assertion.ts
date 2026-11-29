import {
  isConstAssertion,
  isTypeAssertionExpression as isTypeAssertion,
  isOutermostAssertionInChain as isOutermostAssertion,
} from "../shared/type-assertions.ts";
import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode } from "@oxlint/plugins";

import {
  classifyWideningTarget,
  createTypeEnvironment,
  type TypeEnvironment,
} from "../shared/dictionary-types.ts";
import { lexicalTypeParameterNames } from "../shared/lexical-type-parameters.ts";

type TypeAssertion = ESTree.TSAsExpression | ESTree.TSTypeAssertion;

const commentOwnerKinds = new Set([
  "ExpressionStatement",
  "PropertyDefinition",
  "ReturnStatement",
  "ThrowStatement",
  "VariableDeclaration",
]);

function hasInnerAssertion(expression: ESTree.Expression): boolean {
  let current = expression;
  while (current.type === "ParenthesizedExpression")
    current = current.expression;
  return isTypeAssertion(current);
}

function isDangerousTarget(
  type: ESTree.TSType,
  lexicalTypeParameters: ReadonlySet<string>,
  environment: TypeEnvironment,
): boolean {
  if (type.type === "TSParenthesizedType") {
    return isDangerousTarget(
      type.typeAnnotation,
      lexicalTypeParameters,
      environment,
    );
  }
  if (
    type.type === "TSAnyKeyword" ||
    type.type === "TSUnknownKeyword" ||
    type.type === "TSNeverKeyword" ||
    type.type === "TSObjectKeyword" ||
    type.type === "TSTypeLiteral" ||
    type.type === "TSMappedType"
  ) {
    return true;
  }
  if (type.type === "TSUnionType" || type.type === "TSIntersectionType") {
    return type.types.some((member) =>
      isDangerousTarget(member, lexicalTypeParameters, environment),
    );
  }
  if (type.type !== "TSTypeReference" || type.typeName.type !== "Identifier") {
    return false;
  }
  if (lexicalTypeParameters.has(type.typeName.name)) return true;
  return classifyWideningTarget(type, environment) !== null;
}

function hasSafetyComment(
  sourceCode: SourceCode,
  node: TypeAssertion,
): boolean {
  let current: ESTree.Node = node;
  while (true) {
    if (
      sourceCode
        .getCommentsBefore(current)
        .some(
          (comment) =>
            comment.end <= node.start && /\bSAFETY\s*:/u.test(comment.value),
        )
    ) {
      return true;
    }
    if (
      commentOwnerKinds.has(current.type) ||
      current.parent.type === "Program"
    )
      return false;
    current = current.parent;
  }
}

/** Require dangerous type assertions to state the invariant TypeScript cannot express. */
export const requireSafetyCommentForTypeAssertionRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require dangerous TypeScript assertions to have a nearby SAFETY comment without duplicating chained-assertion diagnostics.",
    },
    messages: {
      missingSafetyComment:
        "This type assertion has no `SAFETY:` justification. State the checked invariant immediately before the assertion or its containing statement.",
    },
  },
  createOnce(context) {
    let environment: TypeEnvironment | null = null;
    const checkAssertion = (node: TypeAssertion) => {
      if (
        environment === null ||
        isConstAssertion(node) ||
        !isOutermostAssertion(node)
      ) {
        return;
      }
      const lexicalTypeParameters = lexicalTypeParameterNames(
        node,
        context.sourceCode.visitorKeys,
      );
      if (
        !hasInnerAssertion(node.expression) &&
        !isDangerousTarget(
          node.typeAnnotation,
          lexicalTypeParameters,
          environment,
        )
      ) {
        return;
      }
      if (hasSafetyComment(context.sourceCode, node)) return;
      context.report({ node, messageId: "missingSafetyComment" });
    };

    return {
      Program(node) {
        environment = createTypeEnvironment(node);
      },
      TSAsExpression: checkAssertion,
      TSTypeAssertion: checkAssertion,
    };
  },
});
