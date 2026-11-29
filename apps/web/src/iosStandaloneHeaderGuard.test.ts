// @effect-diagnostics nodeBuiltinImport:off - static source guard test scanning web CSS/HTML/SW files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const WEB_ROOT = NodePath.resolve(import.meta.dirname, "..");

describe("iOS standalone PWA header & asset cache guards", () => {
  it("keeps #ios-pwa-statusbar-shield flush with #root and below header z-index", () => {
    const indexCss = NodeFS.readFileSync(NodePath.join(WEB_ROOT, "src/index.css"), "utf8");
    const standaloneBlocks = [
      ...indexCss.matchAll(/@media\s*\(display-mode:\s*standalone\)\s*\{/g),
    ].map((m) => {
      let depth = 0;
      let endIdx = m.index;
      for (let i = m.index; i < indexCss.length; i++) {
        if (indexCss[i] === "{") depth++;
        else if (indexCss[i] === "}") {
          depth--;
          if (depth === 0) {
            endIdx = i + 1;
            break;
          }
        }
      }
      return indexCss.slice(m.index, endIdx);
    });
    const block = standaloneBlocks.find((b) => b.includes("#ios-pwa-statusbar-shield"));
    expect(block).toBeDefined();

    // Single source-of-truth offset variable so safe-area-inset-top=0 never creates a mismatch.
    expect(block).toMatch(
      /--ios-standalone-top-offset:\s*calc\(max\(env\(safe-area-inset-top\),\s*0px\)/,
    );
    expect(block).toMatch(
      /#ios-pwa-statusbar-shield\s*\{[\s\S]*?height:\s*var\(--ios-standalone-top-offset\)/,
    );
    expect(block).toMatch(/#root\s*\{[\s\S]*?padding-top:\s*var\(--ios-standalone-top-offset\)/);
    expect(block).toMatch(/--workspace-controls-top:\s*var\(--ios-standalone-top-offset\)/);

    const shieldZMatch = block!.match(/#ios-pwa-statusbar-shield\s*\{[\s\S]*?z-index:\s*(\d+)/);
    const headerZMatch = block!.match(/\[data-chat-header\][\s\S]*?\{[\s\S]*?z-index:\s*(\d+)/);
    expect(shieldZMatch).not.toBeNull();
    expect(headerZMatch).not.toBeNull();
    expect(Number(shieldZMatch![1])).toBeLessThan(Number(headerZMatch![1]));
  });

  it("declares default status bar style and statusbar shield element in index.html", () => {
    const indexHtml = NodeFS.readFileSync(NodePath.join(WEB_ROOT, "index.html"), "utf8");
    expect(indexHtml).toContain(
      '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
    );
    expect(indexHtml).toContain('<div id="ios-pwa-statusbar-shield" aria-hidden="true"></div>');
  });

  it("caches only immutable hashed /assets/ files in sw.js without caching HTML or APIs", () => {
    const swJs = NodeFS.readFileSync(NodePath.join(WEB_ROOT, "public/sw.js"), "utf8");
    expect(swJs).toContain("IMMUTABLE_ASSET_PATH_RE");
    expect(swJs).toMatch(/\^\\\/assets\\\/\.\+-\[\\w-\]\{8\}/);
    expect(swJs).not.toContain("index.html");
    expect(swJs).not.toContain("/api/");
  });
});
