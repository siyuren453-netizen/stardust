// @effect-diagnostics nodeBuiltinImport:off - scans the mobile source tree and translation catalog.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { DEFAULT_THREAD_TITLE, displayThreadTitle } from "@t3tools/client-runtime/operations";
import { describe, expect, it } from "vite-plus/test";

import enCatalog from "./translations/en.json";
import zhCatalog from "./translations/zh.json";

const sourceDirectory = NodePath.join(import.meta.dirname, "..");
const rawTitleRender =
  /(?:>|(?<!\$)\{|title=\{|text=\{|threadTitle=\{|name=\{)\s*(?:props\.)?(?:thread|selectedThread|child\.thread|item\.thread|task\.thread|visiblePreview\.thread)\??\.title\s*\}/;

describe("mobile default thread title display", () => {
  it("translates the default New thread title to 新会话 in zh.json", () => {
    const key = "1331de64cc045381" as const;
    expect(enCatalog[key]).toBe(DEFAULT_THREAD_TITLE);
    expect(zhCatalog[key]).toBe("新会话");

    const zhResolver = (() => zhCatalog[key]) as unknown as Parameters<
      typeof displayThreadTitle
    >[1];
    expect(displayThreadTitle(DEFAULT_THREAD_TITLE, zhResolver)).toBe("新会话");
    expect(displayThreadTitle("前端体验评估与优化建议", zhResolver)).toBe("前端体验评估与优化建议");
  });

  it("wraps direct thread title renders through displayThreadTitle in mobile screens", () => {
    const offenders = NodeFS.readdirSync(sourceDirectory, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
      .flatMap((file) =>
        NodeFS.readFileSync(NodePath.join(sourceDirectory, file), "utf8")
          .split("\n")
          .flatMap((line, index) => (rawTitleRender.test(line) ? [`${file}:${index + 1}`] : [])),
      );
    expect(offenders).toEqual([]);
  });
});
