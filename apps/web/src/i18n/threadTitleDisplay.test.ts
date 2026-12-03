// @effect-diagnostics nodeBuiltinImport:off - a plain test that scans the source tree once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

const sourceDirectory = NodePath.join(import.meta.dirname, "..");
const rawTitleRender = /(?:>|(?<!\$)\{|title=\{)\s*(?:thread|shell)\??\.title\s*\}/;

// The server names new threads "New thread"; rendering the raw title shows that English in every
// language. Wrap it: `displayThreadTitle(thread.title)` from `~/i18n`.
it("renders thread titles through displayThreadTitle", () => {
  const offenders = NodeFS.readdirSync(sourceDirectory, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .flatMap((file) =>
      NodeFS.readFileSync(NodePath.join(sourceDirectory, file), "utf8")
        .split("\n")
        .flatMap((line, index) => (rawTitleRender.test(line) ? [`${file}:${index + 1}`] : [])),
    );
  expect(offenders).toEqual([]);
});
