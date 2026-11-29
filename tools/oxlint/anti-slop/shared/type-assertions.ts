import type { ESTree } from "@oxlint/plugins";

export type TypeAssertionExpression =
  | ESTree.TSAsExpression
  | ESTree.TSTypeAssertion;

export function isTypeAssertionExpression(
  node: ESTree.Node,
): node is TypeAssertionExpression {
  return node.type === "TSAsExpression" || node.type === "TSTypeAssertion";
}

export function unwrapParenthesizedExpression(
  expression: ESTree.Expression,
): ESTree.Expression {
  let current = expression;
  while (current.type === "ParenthesizedExpression") {
    current = current.expression;
  }
  return current;
}

export function isConstAssertion(node: TypeAssertionExpression): boolean {
  const { typeAnnotation } = node;
  return (
    typeAnnotation.type === "TSTypeReference" &&
    typeAnnotation.typeName.type === "Identifier" &&
    typeAnnotation.typeName.name === "const"
  );
}

export function isOutermostAssertionInChain(
  node: TypeAssertionExpression,
): boolean {
  let current: ESTree.Expression = node;
  let parent = node.parent;

  while (
    parent.type === "ParenthesizedExpression" &&
    parent.expression === current
  ) {
    current = parent;
    parent = parent.parent;
  }

  return !isTypeAssertionExpression(parent) || parent.expression !== current;
}
