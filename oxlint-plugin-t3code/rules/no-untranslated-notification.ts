import { defineRule, type ESTree } from "@oxlint/plugins";
import * as Option from "effect/Option";

import { getPropertyName, unwrapExpression } from "../utils.ts";

const MESSAGE =
  "Translate notification text with m(msg()), gt(), uiText(), or <T>. Pass user content as a variable. See docs/internals/14_i18n.md.";

const PRODUCT_NAMES = new Set(["Glimmer", "Pi"]);

export default defineRule({
  meta: {
    type: "problem",
    docs: { description: "Require translated text in toasts and system notifications." },
  },
  create(context) {
    const reported = new Set<ESTree.Node>();

    function visitValue(expression: unknown, inspect: (node: ESTree.Node) => void) {
      const visited = new Set<ESTree.Node>();
      visit(expression);

      function visit(expression: unknown) {
        const value = Option.getOrUndefined(unwrapExpression(expression));
        if (!value || visited.has(value)) return;
        visited.add(value);
        switch (value.type) {
          case "ConditionalExpression":
            visit(value.consequent);
            visit(value.alternate);
            break;
          case "LogicalExpression":
            if (value.operator !== "&&") visit(value.left);
            visit(value.right);
            break;
          case "BinaryExpression":
            if (value.operator === "+") {
              visit(value.left);
              visit(value.right);
            }
            break;
          case "Identifier": {
            for (let scope = context.sourceCode.getScope(value); scope;) {
              const variable = scope.set.get(value.name);
              if (!variable) {
                if (!scope.upper) break;
                scope = scope.upper;
                continue;
              }
              const definition = variable.defs[0];
              if (
                variable.defs.length === 1 &&
                definition?.type === "Variable" &&
                definition.parent?.type === "VariableDeclaration" &&
                definition.parent.kind === "const" &&
                definition.node.type === "VariableDeclarator" &&
                definition.node.id.type === "Identifier"
              ) {
                visit(definition.node.init);
              }
              break;
            }
            break;
          }
          default:
            inspect(value);
        }
      }
    }

    function inspectText(expression: unknown) {
      visitValue(expression, (node) => {
        const text =
          node.type === "Literal" && typeof node.value === "string"
            ? node.value
            : node.type === "TemplateLiteral"
              ? node.quasis.map((part) => part.value.cooked).join(" ")
              : "";
        if (/[A-Za-z]/u.test(text) && !PRODUCT_NAMES.has(text.trim()) && !reported.has(node)) {
          reported.add(node);
          context.report({ node, message: MESSAGE });
        }
      });
    }

    function inspectObject(expression: unknown, fields: Record<string, (value: unknown) => void>) {
      const visited = new Set<ESTree.Node>();
      inspect(expression);

      function inspect(value: unknown) {
        visitValue(value, (node) => {
          if (node.type !== "ObjectExpression") return;
          if (visited.has(node)) return;
          visited.add(node);
          for (const property of node.properties) {
            if (property.type === "SpreadElement") {
              inspect(property.argument);
              continue;
            }
            const name = Option.getOrUndefined(getPropertyName(property.key));
            if (name && Object.hasOwn(fields, name)) fields[name]?.(property.value);
          }
        });
      }
    }

    function inspectArray(expression: unknown, inspect: (value: unknown) => void) {
      visitValue(expression, (node) => {
        if (node.type === "ArrayExpression") node.elements.forEach(inspect);
      });
    }

    const toastFields = {
      title: inspectText,
      description: inspectText,
      actionProps: (expression: unknown) => inspectObject(expression, { children: inspectText }),
    };
    const dialogFields = {
      title: inspectText,
      message: inspectText,
      cancelText: inspectText,
      confirmText: inspectText,
    };
    const notificationFields = { title: inspectText, body: inspectText };

    return {
      CallExpression(node) {
        const { callee, arguments: args } = node;
        if (callee.type !== "MemberExpression") return;
        const method = Option.getOrUndefined(getPropertyName(callee.property));
        if (method === "showNotification") {
          inspectText(args[0]);
          inspectObject(args[1], notificationFields);
        } else if (method === "showErrorBox") {
          inspectText(args[0]);
          inspectText(args[1]);
        } else if (method === "showMessageBox") {
          inspectObject(args.at(-1), {
            title: inspectText,
            message: inspectText,
            detail: inspectText,
            buttons: (value) => inspectArray(value, inspectText),
          });
        } else if (
          callee.object.type === "Identifier" &&
          (callee.object.name === "Alert" || callee.object.name === "Dialog")
        ) {
          if (method === "alert" || (method === "prompt" && callee.object.name === "Alert")) {
            inspectText(args[0]);
            inspectText(args[1]);
            inspectArray(args[2], (value) => inspectObject(value, { text: inspectText }));
          } else if (method === "confirm" || method === "prompt") {
            inspectObject(args[0], dialogFields);
          }
        } else if (
          (method === "add" || method === "update") &&
          callee.object.type === "Identifier" &&
          (callee.object.name === "toastManager" || callee.object.name === "anchoredToastManager")
        ) {
          const options = args[method === "add" ? 0 : 1];
          const value = Option.getOrUndefined(unwrapExpression(options));
          if (
            value?.type === "CallExpression" &&
            value.callee.type === "Identifier" &&
            value.callee.name === "stackedThreadToast"
          ) {
            inspectObject(value.arguments[0], toastFields);
          } else {
            inspectObject(options, toastFields);
          }
        }
      },
      NewExpression(node) {
        if (node.callee.type !== "Identifier" || node.callee.name !== "Notification") return;
        inspectText(node.arguments[0]);
        inspectObject(node.arguments[0], notificationFields);
        inspectObject(node.arguments[1], notificationFields);
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier") return;
        if (node.name.name !== "Toast" && node.name.name !== "Notice") return;
        for (const attribute of node.attributes) {
          if (attribute.type !== "JSXAttribute" || attribute.name.type !== "JSXIdentifier") {
            continue;
          }
          const value =
            attribute.value?.type === "JSXExpressionContainer"
              ? attribute.value.expression
              : attribute.value;
          if (attribute.name.name === "message") inspectText(value);
          if (attribute.name.name === "action") inspectObject(value, { label: inspectText });
        }
      },
    };
  },
});
