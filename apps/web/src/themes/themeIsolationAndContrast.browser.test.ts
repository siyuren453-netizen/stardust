import { wcagContrast } from "culori/fn";
import { createElement } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/chat/composerV9.css";
import "~/components/usage/costTokensV9.css";
import "~/components/usage/limitsV9.css";
import "~/components/usage/usagePresentation.css";
import { applyThemePalette } from "~/themePalette";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { render } from "../../test/render";

const root = document.documentElement;

function restoreRootTheme(): Disposable {
  const initialTheme = root.getAttribute("data-theme-id");
  const initialStyle = root.getAttribute("style");
  const initialDark = root.classList.contains("dark");
  return {
    [Symbol.dispose]: () => {
      if (initialTheme === null) root.removeAttribute("data-theme-id");
      else root.setAttribute("data-theme-id", initialTheme);
      if (initialStyle === null) root.removeAttribute("style");
      else root.setAttribute("style", initialStyle);
      root.classList.toggle("dark", initialDark);
    },
  };
}

function applyThemeMode(themeId: string, appearance: "light" | "dark") {
  root.classList.toggle("dark", appearance === "dark");
  applyThemePalette(themeId, appearance);
}

describe("cross-theme isolation, AA tokens, and responsive usage layout", () => {
  it("scopes Glimmer Cobalt and AA tokens strictly to stardust without bleeding into other themes", () => {
    using _theme = restoreRootTheme();
    const lv9 = document.createElement("div");
    lv9.setAttribute("data-lv9-root", "");
    const ctv9 = document.createElement("div");
    ctv9.setAttribute("data-ctv9-root", "");
    document.body.append(lv9, ctv9);
    using _cleanup = {
      [Symbol.dispose]: () => {
        lv9.remove();
        ctv9.remove();
      },
    };

    applyThemeMode("stardust", "light");
    const stardustLightRoot = getComputedStyle(root);
    expect(stardustLightRoot.getPropertyValue("--glimmer-bg").trim().toLowerCase()).toBe("#eaeff5");
    expect(stardustLightRoot.getPropertyValue("--glimmer-desk").trim().toLowerCase()).toBe(
      "#ffffff",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-sub").trim().toLowerCase()).toBe(
      "#f5f7fa",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-sub-header").trim().toLowerCase()).toBe(
      "#e6ebf2",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-raise").trim().toLowerCase()).toBe(
      "#e6ebf2",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-pick").trim().toLowerCase()).toBe(
      "#e1eefc",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-ok-text").trim().toLowerCase()).toBe(
      "#0d7a4a",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-warn").trim().toLowerCase()).toBe(
      "#9a4306",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-bad").trim().toLowerCase()).toBe(
      "#b91c1c",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-lamp-text").trim().toLowerCase()).toBe(
      "#005bb8",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-t3").trim().toLowerCase()).toBe("#5c626d");
    expect(stardustLightRoot.getPropertyValue("--glimmer-t4").trim().toLowerCase()).toBe("#8b8d94");
    expect(getComputedStyle(lv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#0071e3");
    expect(getComputedStyle(ctv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#0071e3");
    expect(getComputedStyle(lv9).getPropertyValue("--ac-text").trim().toLowerCase()).toBe(
      "#005bb5",
    );
    expect(getComputedStyle(ctv9).getPropertyValue("--ac-text").trim().toLowerCase()).toBe(
      "#005bb5",
    );
    expect(getComputedStyle(lv9).getPropertyValue("--v9-blue").trim().toLowerCase()).toBe(
      "#0066cc",
    );

    applyThemeMode("stardust", "dark");
    const stardustDarkRoot = getComputedStyle(root);
    expect(stardustDarkRoot.getPropertyValue("--glimmer-bg").trim().toLowerCase()).toBe("#0a0d13");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-desk").trim().toLowerCase()).toBe(
      "#111620",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-sub").trim().toLowerCase()).toBe("#141a26");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-elev").trim().toLowerCase()).toBe(
      "#18202e",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-warn").trim().toLowerCase()).toBe(
      "#f0b44c",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-bad").trim().toLowerCase()).toBe("#f87171");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-lamp-text").trim().toLowerCase()).toBe(
      "#6eb8ff",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-t3").trim().toLowerCase()).toBe("#a5acb8");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-t4").trim().toLowerCase()).toBe("#5d6068");
    expect(getComputedStyle(lv9).getPropertyValue("--ac-text").trim().toLowerCase()).toBe(
      "#66b3ff",
    );
    expect(getComputedStyle(ctv9).getPropertyValue("--ac-text").trim().toLowerCase()).toBe(
      "#66b3ff",
    );
    expect(getComputedStyle(lv9).getPropertyValue("--v9-blue").trim().toLowerCase()).toBe(
      "#3b9eff",
    );

    for (const themeId of ["ink", "pine", "graphite", "grove", "t3-chat"] as const) {
      for (const appearance of ["light", "dark"] as const) {
        applyThemeMode(themeId, appearance);
        const rootPrimary = getComputedStyle(root).getPropertyValue("--primary").trim();
        const lv9Style = getComputedStyle(lv9);
        const ctv9Style = getComputedStyle(ctv9);
        const lv9Ac = lv9Style.getPropertyValue("--ac").trim();
        const ctv9Ac = ctv9Style.getPropertyValue("--ac").trim();
        const lv9AcText = lv9Style.getPropertyValue("--ac-text").trim().toLowerCase();
        const ctv9AcText = ctv9Style.getPropertyValue("--ac-text").trim().toLowerCase();
        const lv9Blue = lv9Style.getPropertyValue("--v9-blue").trim().toLowerCase();
        expect(lv9Ac).toBe(rootPrimary);
        expect(ctv9Ac).toBe(rootPrimary);
        expect(lv9Ac.toLowerCase()).not.toBe("#2563eb");
        expect(lv9Ac.toLowerCase()).not.toBe("#6ea2ff");
        expect(lv9Ac.toLowerCase()).not.toBe("#ff5a1f");
        expect(ctv9Ac.toLowerCase()).not.toBe("#ff5a1f");
        expect(lv9AcText).not.toBe("#005bb5");
        expect(lv9AcText).not.toBe("#66b3ff");
        expect(ctv9AcText).not.toBe("#005bb5");
        expect(ctv9AcText).not.toBe("#66b3ff");
        expect(lv9Blue).not.toBe("#0066cc");
        expect(lv9Blue).not.toBe("#3b9eff");
        expect(lv9Style.fontFamily).toContain("Microsoft YaHei");
        expect(ctv9Style.fontFamily).toContain("Microsoft YaHei");
      }
    }
  });

  it("keeps Inter Variable in font-sans for both apple and stardust themes", () => {
    using _theme = restoreRootTheme();
    for (const themeId of ["apple", "stardust"] as const) {
      applyThemePalette(themeId, "light");
      const fontSans = getComputedStyle(root).getPropertyValue("--font-sans");
      expect(fontSans).toContain("Inter Variable");
    }
  });

  it("collapses costTokensV9 two-column grid via @container inside narrow dialogs on wide viewports", async () => {
    using _theme = restoreRootTheme();
    await page.viewport(1280, 900);
    applyThemePalette("stardust", "light");
    const host = document.createElement("div");
    host.style.width = "520px";
    const ctv9 = document.createElement("div");
    ctv9.setAttribute("data-ctv9-root", "");
    const grid = document.createElement("div");
    grid.setAttribute("data-ctv9", "two-col-eq");
    const left = document.createElement("div");
    const right = document.createElement("div");
    grid.append(left, right);
    ctv9.append(grid);
    host.append(ctv9);
    document.body.append(host);
    using _cleanup = { [Symbol.dispose]: () => host.remove() };

    const colsNarrow = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/);
    expect(colsNarrow).toHaveLength(1);

    host.style.width = "1000px";
    const colsWide = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/);
    expect(colsWide).toHaveLength(2);
  });

  it("suppresses 3D specular light-bar overlays on usage cards", () => {
    using _theme = restoreRootTheme();
    applyThemePalette("stardust", "light");
    const lv9 = document.createElement("div");
    lv9.setAttribute("data-lv9-root", "");
    const sheen = document.createElement("div");
    sheen.setAttribute("data-lv9", "vessel-sheen");
    const specular = document.createElement("div");
    specular.setAttribute("data-lv9", "liquid-specular");
    const holoSpecular = document.createElement("div");
    holoSpecular.className = "usage-holo-specular";
    lv9.append(sheen, specular, holoSpecular);
    document.body.append(lv9);
    using _cleanup = { [Symbol.dispose]: () => lv9.remove() };

    expect(getComputedStyle(sheen).display).toBe("none");
    expect(getComputedStyle(specular).display).toBe("none");
    expect(getComputedStyle(holoSpecular).display).toBe("none");
  });

  it("keeps code blocks and user messages distinct in both Night Voyage modes", () => {
    using _theme = restoreRootTheme();
    const host = document.createElement("div");
    host.innerHTML = `
      <div class="chat-markdown">
        <div class="chat-markdown-codeblock">
          <div class="chat-markdown-codeblock-header">ts</div>
          <pre><code>const x = 1;</code></pre>
        </div>
      </div>
      <div data-message-role="user">
        <div data-user-message-bubble class="bg-message">hello</div>
      </div>
    `;
    document.body.append(host);
    using _cleanup = { [Symbol.dispose]: () => host.remove() };

    const codeblock = host.querySelector<HTMLElement>(".chat-markdown-codeblock")!;
    const codeHeader = host.querySelector<HTMLElement>(".chat-markdown-codeblock-header")!;
    const userBubble = host.querySelector<HTMLElement>("[data-user-message-bubble]")!;
    applyThemeMode("stardust", "light");
    expect(getComputedStyle(codeblock).backgroundColor).toBe("rgb(245, 247, 250)");
    expect(getComputedStyle(codeHeader).backgroundColor).toBe("rgb(230, 235, 242)");
    expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(238, 243, 250)");
    expect(getComputedStyle(userBubble).boxShadow).toContain("inset");
    applyThemeMode("stardust", "dark");
    expect(getComputedStyle(codeblock).backgroundColor).toBe("rgb(20, 26, 38)");
    expect(getComputedStyle(codeHeader).backgroundColor).toBe("rgb(24, 32, 46)");
    expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(25, 34, 51)");
    expect(getComputedStyle(userBubble).boxShadow).toBe("none");
  });

  it("maintains three distinct surface layers on stardust, paper, and celadon", () => {
    using _theme = restoreRootTheme();
    const probe = document.createElement("div");
    const chrome = document.createElement("div");
    chrome.style.backgroundColor = "var(--glimmer-bg)";
    const desk = document.createElement("div");
    desk.style.backgroundColor = "var(--glimmer-desk)";
    const sub = document.createElement("div");
    sub.style.backgroundColor = "var(--glimmer-sub)";
    probe.append(chrome, desk, sub);
    document.body.append(probe);
    using _cleanup = { [Symbol.dispose]: () => probe.remove() };

    for (const themeId of ["stardust", "glimmer-paper", "glimmer-celadon"] as const) {
      for (const appearance of ["light", "dark"] as const) {
        applyThemeMode(themeId, appearance);
        const bgChrome = getComputedStyle(chrome).backgroundColor;
        const bgDesk = getComputedStyle(desk).backgroundColor;
        const bgSub = getComputedStyle(sub).backgroundColor;
        expect(new Set([bgChrome, bgDesk, bgSub]).size).toBe(3);
      }
    }
  });

  it.each([
    ["stardust", "light", "#f7f7f8", "#ffffff", "#2563eb"],
    ["stardust", "dark", "#18191c", "#1e1f23", "#6ea2ff"],
    ["glimmer-paper", "light", "#f2eee6", "#fbf9f4", "#2f4d8a"],
    ["glimmer-paper", "dark", "#15130f", "#1c1915", "#93ade4"],
    ["glimmer-celadon", "light", "#edf1ef", "#fafcfb", "#1c7466"],
    ["glimmer-celadon", "dark", "#0b100e", "#111816", "#55c4b0"],
  ] as const)(
    "paints %s in %s with readable text and actions",
    (theme, appearance, chrome, canvas, accent) => {
      using _theme = restoreRootTheme();
      applyThemeMode(theme, appearance);

      expect(root.dataset.themeId).toBe(theme);
      const styles = getComputedStyle(root);
      const token = (name: string) => styles.getPropertyValue(name).trim().toLowerCase();
      expect(token("--app-theme-chrome")).toBe(chrome);
      expect(token("--app-theme-canvas")).toBe(canvas);
      expect(token("--app-theme-accent")).toBe(accent);
      for (const [foreground, background] of [
        ["text", "canvas"],
        ["text-muted", "canvas"],
        ["text-muted", "chrome"],
        ["text-muted", "surface-raised"],
        ["text-muted", "sidebar-border"],
        // Status bar, folder counts, badges and timestamps sit on chrome, raised rows and tinted pills (HIG accessibility: 4.5:1 up to 17pt).
        ["secondary-label", "canvas"],
        ["secondary-label", "chrome"],
        ["secondary-label", "surface-raised"],
        ["secondary-label", "sidebar-border"],
        ["accent", "canvas"],
        ["accent", "chrome"],
        ["sidebar-muted-foreground", "sidebar"],
        ["sidebar-muted-foreground", "sidebar-border"],
        ["placeholder", "surface-raised"],
        ["accent-foreground", "accent"],
        ["message-foreground", "message-surface"],
        ["message-action-foreground", "message-action"],
      ]) {
        expect(
          wcagContrast(token(`--app-theme-${foreground}`), token(`--app-theme-${background}`)),
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it("keeps the composer and reading surface opaque with wallpaper enabled", async () => {
    using _theme = restoreRootTheme();
    root.dataset.stardustWallpaper = "on";
    using _wallpaper = { [Symbol.dispose]: () => delete root.dataset.stardustWallpaper };
    await using screen = await render(
      createElement(
        "main",
        { "data-slot": "sidebar-inset" },
        createElement(
          ComposerSurface.Shell,
          null,
          createElement(ComposerSurface.Host, null, createElement("input")),
        ),
      ),
    );

    for (const appearance of ["light", "dark"] as const) {
      applyThemeMode("stardust", appearance);
      const inset = screen.container.querySelector("main")!;
      const host = inset.querySelector('[data-slot="composer-host"]')!;
      expect(getComputedStyle(inset).backgroundColor).toBe(
        appearance === "light" ? "rgb(255, 255, 255)" : "rgb(17, 22, 32)",
      );
      expect(getComputedStyle(host).backgroundColor).toBe(
        appearance === "light" ? "rgb(243, 246, 250)" : "rgb(24, 32, 46)",
      );
      expect(getComputedStyle(inset).backdropFilter).toBe("none");
      expect(getComputedStyle(host).backdropFilter).toBe("none");
      expect(getComputedStyle(host, "::after").borderTopWidth).toBe("1px");
      // The accent is kept for things to act on, so focus leaves the hairline outline as it is.
      const restingOutline = getComputedStyle(host, "::after").borderTopColor;
      inset.querySelector("input")!.focus();
      expect(getComputedStyle(host, "::after").borderTopColor).toBe(restingOutline);
      inset.querySelector("input")!.blur();
    }
  });
});
