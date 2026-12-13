import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

interface JsxAttribute {
  readonly type: string;
  readonly name?: { readonly name?: string };
  readonly value?: {
    readonly value?: unknown;
    readonly expression?: { readonly value?: unknown };
  } | null;
}

interface JsxOpeningElement {
  readonly type: string;
  readonly name?: { readonly name?: string };
  readonly attributes?: readonly JsxAttribute[];
  readonly loc?: { readonly start: { readonly line: number } };
}

const mobileRoot = NodePath.resolve(import.meta.dirname, "../../../..");
const sourceDirectory = NodePath.join(mobileRoot, "src");
const requireFromMobile = NodeModule.createRequire(NodePath.join(mobileRoot, "package.json"));
const babel: {
  parseSync: (source: string, options: Record<string, unknown>) => unknown;
  types: { traverseFast: (ast: unknown, visit: (node: JsxOpeningElement) => void) => void };
} = requireFromMobile("@babel/core");

const scrollContainers = new Set([
  "LegendList",
  "NativeScrollView",
  "ScreenScrollView",
  "ScrollView",
]);
const assistantHubPanel = "custom/AssistantHubPanel.tsx";
const pages = NodeFS.readdirSync(sourceDirectory, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
  .map((file) => ({
    file: file.split(NodePath.sep).join("/"),
    source: NodeFS.readFileSync(NodePath.join(sourceDirectory, file), "utf8"),
  }))
  .filter(
    ({ file, source }) =>
      file === assistantHubPanel ||
      /\bimport\s+(?!type\b)[^;]*?\bfrom\s+["'][^"']*\/WorkspacePageBar["']/.test(source),
  )
  .sort((left, right) => left.file.localeCompare(right.file));

it.each(pages)("$file clears the native workspace header", ({ file, source }) => {
  // The assistant transcript uses the measured overlay so its scroll anchor includes the header.
  if (file === "features/assistants/AssistantConversationView.tsx") {
    expect(source).toContain('contentInsetAdjustmentBehavior="never"');
    expect(source).toContain("paddingTop: props.topOverlap + 12");
    const route = NodeFS.readFileSync(
      NodePath.join(sourceDirectory, "features/assistants/AssistantChatRouteScreen.tsx"),
      "utf8",
    );
    expect(route).toContain("const barOverlap = useBarOverlap()");
    expect(route).toContain("topOverlap={barOverlap}");
    return;
  }
  const ast = babel.parseSync(source, {
    babelrc: false,
    configFile: false,
    filename: file,
    parserOpts: { plugins: ["typescript", "jsx"] },
  });
  const missingAutomaticInsets: number[] = [];
  let verticalContainers = 0;
  let rendersAssistantHubPanel = false;
  babel.types.traverseFast(ast, (node) => {
    if (node.type !== "JSXOpeningElement" || !node.name?.name || !node.attributes) return;
    if (node.name.name === "AssistantHubPanel") rendersAssistantHubPanel = true;
    if (!scrollContainers.has(node.name.name)) return;

    const attributes = node.attributes.filter((attribute) => attribute.type === "JSXAttribute");
    if (
      attributes.some(
        (attribute) =>
          attribute.name?.name === "horizontal" &&
          (attribute.value === null || attribute.value?.expression?.value === true),
      )
    )
      return;

    verticalContainers += 1;
    const adjustment = attributes.find(
      (attribute) => attribute.name?.name === "contentInsetAdjustmentBehavior",
    );
    if (adjustment?.value?.value !== "automatic") {
      missingAutomaticInsets.push(node.loc?.start.line ?? 0);
    }
  });

  expect(source).not.toMatch(/contentInsetAdjustmentBehavior\s*=\s*["']never["']/);
  expect(
    missingAutomaticInsets,
    'Set contentInsetAdjustmentBehavior="automatic" on these vertical scroll containers',
  ).toEqual([]);
  // The assistant hub renders its scroll container in AssistantHubPanel, which is checked separately.
  expect(verticalContainers > 0 || rendersAssistantHubPanel).toBe(true);
});
