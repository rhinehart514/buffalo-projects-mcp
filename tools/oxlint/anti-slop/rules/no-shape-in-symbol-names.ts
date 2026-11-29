import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const FORBIDDEN_SYMBOL_NAME = "shape";

function containsForbiddenSymbolName(name: string): boolean {
	const normalized = name.toLowerCase();
	return normalized !== FORBIDDEN_SYMBOL_NAME && normalized.includes(FORBIDDEN_SYMBOL_NAME);
}

type BindingPattern = ESTree.BindingPattern | ESTree.TSParameterProperty;

/** Ban structure-oriented `*Shape` declarations without policing property access or visual UI APIs. */
export const noForbiddenTermInSymbolNamesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
				'Disallow the case-insensitive substring "shape" in declaration and binding names, while permitting the exact visual term "shape".',
    },
    messages: {
      forbiddenSymbolName:
        'Rename symbol "{{name}}" for its domain role; "shape" describes structure rather than ownership.',
    },
  },
  createOnce(context) {
    const reportForbiddenSymbolName = (node: ESTree.Node & { name: string }) => {
      if (!containsForbiddenSymbolName(node.name)) return;
      context.report({
        node,
        messageId: "forbiddenSymbolName",
        data: { name: node.name },
      });
    };
		const reportKey = (key: ESTree.PropertyKey, computed: boolean) => {
			if (!computed && (key.type === "Identifier" || key.type === "PrivateIdentifier")) {
				reportForbiddenSymbolName(key);
			}
		};
		const reportPattern = (pattern: BindingPattern): void => {
			if (pattern.type === "Identifier") {
				reportForbiddenSymbolName(pattern);
				return;
			}
			if (pattern.type === "TSParameterProperty") {
				reportPattern(pattern.parameter);
				return;
			}
			if (pattern.type === "AssignmentPattern") {
				reportPattern(pattern.left);
				return;
			}
			if (pattern.type === "RestElement") {
				reportPattern(pattern.argument);
				return;
			}
			if (pattern.type === "ArrayPattern") {
				for (const element of pattern.elements) {
					if (element !== null) reportPattern(element);
				}
				return;
			}
			for (const property of pattern.properties) {
				if (property.type === "RestElement") reportPattern(property.argument);
				else reportPattern(property.value);
			}
		};
		const reportFunction = (
			node: ESTree.ArrowFunctionExpression | ESTree.Function,
		) => {
			if (node.type !== "ArrowFunctionExpression" && node.id !== null) {
				reportForbiddenSymbolName(node.id);
			}
			for (const parameter of node.params) reportPattern(parameter);
		};

    return {
			VariableDeclarator(node) {
				reportPattern(node.id);
			},
			ArrowFunctionExpression: reportFunction,
			FunctionDeclaration: reportFunction,
			FunctionExpression: reportFunction,
			TSDeclareFunction: reportFunction,
			TSEmptyBodyFunctionExpression: reportFunction,
			ClassDeclaration(node) {
				if (node.id !== null) reportForbiddenSymbolName(node.id);
			},
			ClassExpression(node) {
				if (node.id !== null) reportForbiddenSymbolName(node.id);
			},
			TSTypeAliasDeclaration(node) {
				reportForbiddenSymbolName(node.id);
			},
			TSInterfaceDeclaration(node) {
				reportForbiddenSymbolName(node.id);
			},
			TSEnumDeclaration(node) {
				reportForbiddenSymbolName(node.id);
			},
			ImportSpecifier(node) {
				reportForbiddenSymbolName(node.local);
			},
			ImportDefaultSpecifier(node) {
				reportForbiddenSymbolName(node.local);
			},
			ImportNamespaceSpecifier(node) {
				reportForbiddenSymbolName(node.local);
			},
			CatchClause(node) {
				if (node.param !== null) reportPattern(node.param);
			},
			PropertyDefinition(node) {
				reportKey(node.key, node.computed);
			},
			MethodDefinition(node) {
				reportKey(node.key, node.computed);
			},
			TSPropertySignature(node) {
				reportKey(node.key, node.computed);
			},
			TSMethodSignature(node) {
				reportKey(node.key, node.computed);
				for (const parameter of node.params) reportPattern(parameter);
			},
    };
  },
});
