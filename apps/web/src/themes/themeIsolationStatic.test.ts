// @effect-diagnostics nodeBuiltinImport:off - static guard test reading theme/UI source files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

const webSrc = NodePath.resolve(import.meta.dirname, "..");
const readWebFile = (rel: string) => NodeFS.readFileSync(NodePath.join(webSrc, rel), "utf8");

describe("Glimmer v2.7 theme isolation and contrast guards", () => {
  it("decouples apple.css and stardust.css and eliminates shared theme selectors in core sheets", () => {
    const appleCss = readWebFile("themes/apple.css");
    const stardustCss = readWebFile("themes/stardust.css");
    const indexCss = readWebFile("index.css");
    const composerCss = readWebFile("components/chat/composerV9.css");
    const quotaCss = readWebFile("components/usage/quotaTopbar.module.css");
    const limitsCss = readWebFile("components/usage/limitsV9.css");

    expect(appleCss).not.toContain('data-theme-id="stardust"');
    expect(indexCss).not.toContain("Inter Variable");
    expect(stardustCss).not.toContain('data-theme-id="apple"');

    const sharedSelector = /:is\(\[data-theme-id="apple"\],\s*\[data-theme-id="stardust"\]\)/;
    expect(indexCss).not.toMatch(sharedSelector);
    expect(composerCss).not.toMatch(sharedSelector);
    expect(quotaCss).not.toMatch(sharedSelector);
    expect(limitsCss).not.toMatch(sharedSelector);
  });

  it("sizes only the icon send button, never every composer submit button", () => {
    for (const file of [
      "themes/apple.css",
      "themes/stardust.css",
      "components/chat/composerV9.css",
    ]) {
      expect(
        readWebFile(file),
        `${file}: add [data-composer-send] after button[type="submit"]; the bare selector also matches the labelled "Submit" answer pill and squeezes it into a 30px circle`,
      ).not.toMatch(/button\[type="submit"\](?!\[data-composer-send\])/);
    }
  });

  it("removes hardcoded legacy bright orange #ff5a1f from all Usage stylesheets", () => {
    for (const file of [
      "components/usage/limitsV9.css",
      "components/usage/costTokensV9.css",
      "components/usage/usagePresentation.css",
      "components/usage/quotaTopbar.module.css",
    ]) {
      const css = readWebFile(file);
      expect(css, file).not.toMatch(/#(?:ff5a1f|ff6a33|e84d14)\b/i);
    }
  });

  it("forbids using --glimmer-t4 as text color in SidebarThreadRow", () => {
    const sidebarRow = readWebFile("components/sidebar/SidebarThreadRow.tsx");
    expect(sidebarRow).not.toContain("text-(--glimmer-t4)");
  });

  it("removes legacy cyan-black and bright orange search highlight from StyledDiffCodeView", () => {
    const diffView = readWebFile("components/diffs/StyledDiffCodeView.tsx");
    expect(diffView).not.toContain("#0e1a20");
    expect(diffView).not.toContain("rgba(14, 26, 32");
    expect(diffView).not.toMatch(/#ff9632/i);
  });
});
