import { defineRule } from "@oxlint/plugins";

import type { Context, ESTree } from "@oxlint/plugins";

type RuntimeFunction = ESTree.ArrowFunctionExpression | ESTree.Function;

const ENVIRONMENT_GLOBALS = new Set([
	"document",
	"globalThis",
	"navigator",
	"process",
	"self",
	"window",
]);

const CAPABILITY_METHODS = new Set([
	"cancel",
	"getReader",
	"json",
	"read",
	"text",
]);

function isRuntimeFunction(node: ESTree.Node): node is RuntimeFunction {
	return (
		node.type === "ArrowFunctionExpression" ||
		node.type === "FunctionDeclaration" ||
		node.type === "FunctionExpression"
	);
}

function isInsideTypeGuard(node: ESTree.Node): boolean {
	let current: ESTree.Node | null = node.parent;
	while (current !== null && current.type !== "Program") {
		if (isRuntimeFunction(current)) {
			return current.returnType?.typeAnnotation.type === "TSTypePredicate";
		}
		current = current.parent;
	}
	return false;
}

function environmentGlobalRoot(
	node: ESTree.Expression,
): ESTree.IdentifierReference | null {
	if (node.type === "Identifier") {
		return node;
	}
	if (node.type === "ChainExpression" || node.type === "ParenthesizedExpression") {
		return environmentGlobalRoot(node.expression);
	}
	if (
		node.type === "StaticMemberExpression" ||
		node.type === "ComputedMemberExpression"
	) {
		return environmentGlobalRoot(node.object);
	}
	// Oxlint's ESTree compatibility layer may expose the shared ESTree name at
	// runtime even though its public types split static and computed members.
	if ((node as { type: string }).type === "MemberExpression") {
		return environmentGlobalRoot(
			(node as ESTree.Expression & { object: ESTree.Expression }).object,
		);
	}
	return null;
}

function isEnvironmentProbe(
	context: Context,
	node: ESTree.UnaryExpression,
): boolean {
	const root = environmentGlobalRoot(node.argument);
	if (root === null || !ENVIRONMENT_GLOBALS.has(root.name)) {
		return false;
	}
	if (context.sourceCode.isGlobalReference(root)) {
		return true;
	}
	for (const scope of context.sourceCode.scopeManager.scopes) {
		const reference = scope.references.find(
			(candidate) => candidate.identifier === root,
		);
		if (reference !== undefined) {
			return (
				reference.resolved === null || reference.resolved.defs.length === 0
			);
		}
	}
	return false;
}

function isFunctionComparison(node: ESTree.UnaryExpression): boolean {
	const parent = node.parent;
	if (parent.type !== "BinaryExpression") {
		return false;
	}
	if (!["===", "!==", "==", "!="].includes(parent.operator)) {
		return false;
	}
	const counterpart = parent.left === node ? parent.right : parent.left;
	return counterpart.type === "Literal" && counterpart.value === "function";
}

function capabilityName(node: ESTree.Expression): string | null {
	if (node.type === "ChainExpression" || node.type === "ParenthesizedExpression") {
		return capabilityName(node.expression);
	}
	if (node.type === "Identifier") {
		return /^on[A-Z]/u.test(node.name) ? node.name : null;
	}
	if (node.type !== "MemberExpression") {
		return null;
	}
	if (!node.computed && node.property.type === "Identifier") {
		return CAPABILITY_METHODS.has(node.property.name)
			? node.property.name
			: null;
	}
	if (
		node.computed &&
		node.property.type === "Literal" &&
		typeof node.property.value === "string"
	) {
		return CAPABILITY_METHODS.has(node.property.value)
			? node.property.value
			: null;
	}
	return null;
}

function referenceFor(
	context: Context,
	node: ESTree.IdentifierReference,
) {
	for (const scope of context.sourceCode.scopeManager.scopes) {
		const reference = scope.references.find(
			(candidate) => candidate.identifier === node,
		);
		if (reference !== undefined) {
			return reference;
		}
	}
	return null;
}

function declaredTypeAnnotation(
	node: ESTree.Node,
): ESTree.TSTypeAnnotation | null {
	let current: ESTree.Node | null = node;
	while (current !== null && !isRuntimeFunction(current)) {
		const candidate = current as ESTree.Node & {
			typeAnnotation?: ESTree.TSTypeAnnotation | null;
		};
		if (candidate.typeAnnotation?.type === "TSTypeAnnotation") {
			return candidate.typeAnnotation;
		}
		current = current.parent;
	}
	return null;
}

function hasUnknownTopType(
	context: Context,
	annotation: ESTree.TSTypeAnnotation,
): boolean {
	const visit = (node: ESTree.Node): boolean => {
		if (node.type === "TSUnknownKeyword" || node.type === "TSAnyKeyword") {
			return true;
		}
		for (const key of context.sourceCode.visitorKeys[node.type] ?? []) {
			const child = (node as unknown as Record<string, unknown>)[key];
			if (Array.isArray(child)) {
				if (
					child.some(
						(value) =>
							typeof value === "object" &&
							value !== null &&
							visit(value as ESTree.Node),
					)
				) {
					return true;
				}
			} else if (
				typeof child === "object" &&
				child !== null &&
				visit(child as ESTree.Node)
			) {
				return true;
			}
		}
		return false;
	};
	return visit(annotation);
}

function expressionHasStaticType(
	context: Context,
	node: ESTree.Expression,
	seen: Set<ESTree.Node>,
): boolean {
	if (seen.has(node)) {
		return false;
	}
	seen.add(node);
	if (node.type === "ChainExpression" || node.type === "ParenthesizedExpression") {
		return expressionHasStaticType(context, node.expression, seen);
	}
	if (node.type === "MemberExpression") {
		return expressionHasStaticType(context, node.object, seen);
	}
	if (node.type !== "Identifier") {
		return false;
	}
	const reference = referenceFor(context, node);
	const definition = reference?.resolved?.defs[0];
	if (definition === undefined) {
		return false;
	}
	const annotation = declaredTypeAnnotation(definition.name);
	if (annotation !== null) {
		return !hasUnknownTopType(context, annotation);
	}
	if (definition.type === "Variable" && definition.node.type === "VariableDeclarator") {
		return (
			definition.node.init !== null &&
			expressionHasStaticType(context, definition.node.init, seen)
		);
	}
	return false;
}

function isTypedCapabilityProbe(
	context: Context,
	node: ESTree.UnaryExpression,
): boolean {
	if (!isFunctionComparison(node) || capabilityName(node.argument) === null) {
		return false;
	}
	const target =
		node.argument.type === "MemberExpression"
			? node.argument.object
			: node.argument;
	return expressionHasStaticType(context, target, new Set());
}

/** Disallow runtime typeof checks that narrow unparsed values instead of decoding them. */
export const noRuntimeTypeofRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description:
				"Disallow runtime typeof checks; external values must be decoded into meaningful types at their I/O boundary.",
		},
		messages: {
			runtimeTypeof:
				"A `typeof` check narrows a representation without establishing its contract. Parse input at its I/O boundary, then branch on the domain value.",
		},
		schema: [
			{
				type: "object",
				properties: {
					allowInTypeGuards: { type: "boolean" },
				},
				additionalProperties: false,
			},
		],
		defaultOptions: [{ allowInTypeGuards: false }],
	},
	createOnce(context) {
		return {
			UnaryExpression(node) {
				const option = context.options?.[0];
				const allowInTypeGuards =
					typeof option === "object" &&
					option !== null &&
					!Array.isArray(option) &&
					option.allowInTypeGuards === true;
				if (
					node.operator === "typeof" &&
					!isEnvironmentProbe(context, node) &&
					!isTypedCapabilityProbe(context, node) &&
					(!allowInTypeGuards || !isInsideTypeGuard(node))
				) {
					context.report({ node, messageId: "runtimeTypeof" });
				}
			},
		};
	},
});
