import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

import { resolveAutoGrowComposerEditorMetrics } from "./composerAutoGrow";

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

describe("resolveAutoGrowComposerEditorMetrics", () => {
  const defaultBody = { fontSize: 17, lineHeight: 23 };

  it("centers single-line text and grows up to 4 lines without clipping on iOS", () => {
    const empty = resolveAutoGrowComposerEditorMetrics({
      text: defaultBody,
      value: "",
      contentHeight: 69,
      minHeight: 44,
      platformOs: "ios",
    });
    expect(empty).toEqual({
      inset: 10,
      height: 44,
      scrollEnabled: false,
      singleLineCentered: true,
    });

    const twoLines = resolveAutoGrowComposerEditorMetrics({
      text: defaultBody,
      value: "第一行中文输入\n第二行中文输入",
      contentHeight: 46,
      minHeight: 44,
      platformOs: "ios",
    });
    expect(twoLines).toEqual({
      inset: 10,
      height: 66,
      scrollEnabled: false,
      singleLineCentered: false,
    });

    const fourLines = resolveAutoGrowComposerEditorMetrics({
      text: defaultBody,
      value: "1\n2\n3\n4",
      contentHeight: 92,
      minHeight: 44,
      platformOs: "ios",
    });
    expect(fourLines).toEqual({
      inset: 10,
      height: 112,
      scrollEnabled: true,
      singleLineCentered: false,
    });

    const fiveLines = resolveAutoGrowComposerEditorMetrics({
      text: defaultBody,
      value: "1\n2\n3\n4\n5",
      contentHeight: 115,
      minHeight: 44,
      platformOs: "ios",
    });
    expect(fiveLines).toEqual({
      inset: 10,
      height: 112,
      scrollEnabled: true,
      singleLineCentered: false,
    });
  });

  it("scales cleanly with larger dynamic type and keeps scrolling enabled on Android", () => {
    const largeIos = resolveAutoGrowComposerEditorMetrics({
      text: { fontSize: 20, lineHeight: 28.75 },
      value: "大号字体\n第二行",
      contentHeight: 58,
      minHeight: 44,
      platformOs: "ios",
    });
    expect(largeIos.inset).toBe(8);
    expect(largeIos.height).toBe(74);
    expect(largeIos.scrollEnabled).toBe(false);

    const androidSingle = resolveAutoGrowComposerEditorMetrics({
      text: defaultBody,
      value: "单行",
      contentHeight: 23,
      minHeight: 44,
      platformOs: "android",
    });
    expect(androidSingle).toEqual({
      inset: 10,
      height: 44,
      scrollEnabled: true,
      singleLineCentered: true,
    });
  });

  it("caps vertical inset for taller multi-line fallback editors", () => {
    const fallback = resolveAutoGrowComposerEditorMetrics({
      text: defaultBody,
      value: "草稿内容",
      contentHeight: 23,
      minHeight: 64,
      platformOs: "ios",
    });
    expect(fallback.inset).toBe(12);
    expect(fallback.height).toBe(64);
  });
});

describe("ComposerEditor auto-grow guard", () => {
  it("requires every mobile ComposerEditor mount to wire content-size height growth", () => {
    const srcRoot = NodePath.resolve(__dirname, "..");
    const offenders: string[] = [];

    for (const filePath of collectSourceFiles(srcRoot)) {
      const source = NodeFS.readFileSync(filePath, "utf8");
      if (!/<ComposerEditor(?=[\s/>])/.test(source)) continue;
      const wiresHeightGrowth =
        source.includes("useCompactComposerEditor") ||
        source.includes("useAutoGrowComposerEditor") ||
        source.includes("onContentSizeChange") ||
        (source.includes("{...autoGrowEditor.editorProps}") &&
          source.includes("height: autoGrowEditor.height") &&
          source.includes('from "./use-assistant-conversation"') &&
          NodeFS.readFileSync(
            NodePath.join(NodePath.dirname(filePath), "use-assistant-conversation.ts"),
            "utf8",
          ).includes("const autoGrowEditor = useAutoGrowComposerEditor("));
      if (!wiresHeightGrowth) {
        offenders.push(NodePath.relative(srcRoot, filePath));
      }
    }

    expect(
      offenders,
      `Every <ComposerEditor> mount must wire useAutoGrowComposerEditor, useCompactComposerEditor, or onContentSizeChange because the native ExpoView has no intrinsic Yoga height and clips line 1 when stuck at minHeight. Fix: ${offenders.join(", ")}`,
    ).toEqual([]);
  });
});
