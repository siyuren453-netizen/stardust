import { wcagContrast } from "culori/fn";
import { createElement } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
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
    expect(stardustLightRoot.getPropertyValue("--glimmer-bg").trim().toLowerCase()).toBe("#f7f7f5");
    expect(stardustLightRoot.getPropertyValue("--glimmer-desk").trim().toLowerCase()).toBe(
      "#f7f7f5",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-sub").trim().toLowerCase()).toBe(
      "#f7f7f5",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-elev").trim().toLowerCase()).toBe(
      "#ffffff",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-sub-header").trim().toLowerCase()).toBe(
      "#ffffff",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-raise").trim().toLowerCase()).toBe(
      "#ffffff",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-pick").trim().toLowerCase()).toBe(
      "#edf3ff",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-ok-text").trim().toLowerCase()).toBe(
      "#047857",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-warn").trim().toLowerCase()).toBe(
      "#d97706",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-bad").trim().toLowerCase()).toBe(
      "#dc2626",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-lamp-text").trim().toLowerCase()).toBe(
      "#1d4ed8",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-t3").trim().toLowerCase()).toBe("#5e5e59");
    expect(stardustLightRoot.getPropertyValue("--glimmer-t4").trim().toLowerCase()).toBe("#85857f");
    expect(getComputedStyle(lv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#2563eb");
    expect(getComputedStyle(ctv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#2563eb");
    expect(getComputedStyle(lv9).getPropertyValue("--ac-text").trim().toLowerCase()).toBe(
      "#1d4ed8",
    );
    expect(getComputedStyle(lv9).getPropertyValue("--v9-blue").trim().toLowerCase()).toBe(
      "#1d4ed8",
    );

    applyThemeMode("stardust", "dark");
    const stardustDarkRoot = getComputedStyle(root);
    expect(stardustDarkRoot.getPropertyValue("--glimmer-bg").trim().toLowerCase()).toBe("#0c0c0e");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-desk").trim().toLowerCase()).toBe(
      "#0c0c0e",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-sub").trim().toLowerCase()).toBe("#0c0c0e");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-elev").trim().toLowerCase()).toBe(
      "#141417",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-raise").trim().toLowerCase()).toBe(
      "#1a1a1f",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-ok").trim().toLowerCase()).toBe("#34d399");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-warn").trim().toLowerCase()).toBe(
      "#f59e0b",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-bad").trim().toLowerCase()).toBe("#fb7185");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-lamp-text").trim().toLowerCase()).toBe(
      "#bfdbfe",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-t3").trim().toLowerCase()).toBe("#a1a1aa");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-t4").trim().toLowerCase()).toBe("#71717a");
    expect(getComputedStyle(lv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#60a5fa");
    expect(getComputedStyle(ctv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#60a5fa");
    expect(getComputedStyle(lv9).getPropertyValue("--ac-text").trim().toLowerCase()).toBe(
      "#bfdbfe",
    );
    expect(getComputedStyle(lv9).getPropertyValue("--v9-blue").trim().toLowerCase()).toBe(
      "#bfdbfe",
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
        expect(lv9Ac.toLowerCase()).not.toBe("#ffb629");
        expect(lv9Ac.toLowerCase()).not.toBe("#2563eb");
        expect(ctv9Ac.toLowerCase()).not.toBe("#2563eb");
        expect(lv9Ac.toLowerCase()).not.toBe("#ff5a1f");
        expect(ctv9Ac.toLowerCase()).not.toBe("#ff5a1f");
        expect(lv9AcText).not.toBe("#925100");
        expect(lv9AcText).not.toBe("#ffc454");
        expect(ctv9AcText).not.toBe("#925100");
        expect(ctv9AcText).not.toBe("#ffc454");
        expect(lv9Blue).not.toBe("#925100");
        expect(lv9Blue).not.toBe("#ffc454");
        expect(lv9Style.fontFamily).toContain("Microsoft YaHei");
        expect(ctv9Style.fontFamily).toContain("Microsoft YaHei");
      }
    }
  });

  it("keeps system fonts in font-sans for both apple and stardust themes", () => {
    using _theme = restoreRootTheme();
    for (const themeId of ["apple", "stardust"] as const) {
      applyThemePalette(themeId, "light");
      const fontSans = getComputedStyle(root).getPropertyValue("--font-sans");
      expect(fontSans).toContain("PingFang SC");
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
    expect(getComputedStyle(codeblock).backgroundColor).toBe("rgb(243, 243, 239)");
    expect(getComputedStyle(codeHeader).backgroundColor).toBe("rgb(243, 243, 239)");
    expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(240, 240, 236)");
    expect(getComputedStyle(userBubble).boxShadow).toBe("none");
    applyThemeMode("stardust", "dark");
    expect(getComputedStyle(codeblock).backgroundColor).toBe("rgb(17, 17, 20)");
    expect(getComputedStyle(codeHeader).backgroundColor).toBe("rgb(17, 17, 20)");
    expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(28, 28, 34)");
    expect(getComputedStyle(userBubble).boxShadow).toBe("none");
  });

  it.each([
    ["stardust", "light", "#f7f7f5", "#f7f7f5", "#2563eb"],
    ["stardust", "dark", "#0c0c0e", "#0c0c0e", "#60a5fa"],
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
        // Status bar, folder counts, badges and timestamps sit on chrome, raised rows and tinted pills (HIG accessibility: 4.5:1 up to 17pt).
        ["secondary-label", "canvas"],
        ["secondary-label", "chrome"],
        ["secondary-label", "surface-raised"],
        [theme === "stardust" ? "accent-surface-foreground" : "accent", "canvas"],
        [theme === "stardust" ? "accent-surface-foreground" : "accent", "chrome"],
        ["sidebar-muted-foreground", "sidebar"],
        [theme === "stardust" ? "text-muted" : "placeholder", "surface-raised"],
        ["accent-foreground", "accent"],
        ["message-foreground", "message-surface"],
        ["message-action-foreground", "message-action"],
      ]) {
        const isAppleBlueLightFill =
          theme === "stardust" &&
          appearance === "light" &&
          (background === "accent" || background === "message-action");
        expect(
          wcagContrast(token(`--app-theme-${foreground}`), token(`--app-theme-${background}`)),
        ).toBeGreaterThanOrEqual(isAppleBlueLightFill ? 4.0 : 4.5);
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
        appearance === "light" ? "rgb(247, 247, 245)" : "rgb(12, 12, 14)",
      );
      expect(getComputedStyle(host).backgroundColor).toBe(
        appearance === "light" ? "rgb(255, 255, 255)" : "rgb(20, 20, 23)",
      );
      expect(getComputedStyle(inset).backdropFilter).toBe("none");
      expect(getComputedStyle(host).backdropFilter).toBe("none");
      expect(getComputedStyle(host, "::after").borderTopWidth).toBe("1px");
      // Scheme A Apple Blue tints the composer hairline on focus-within using --ring.
      const restingOutline = getComputedStyle(host, "::after").borderTopColor;
      inset.querySelector("input")!.focus();
      await vi.waitFor(() =>
        expect(getComputedStyle(host, "::after").borderTopColor).not.toBe(restingOutline),
      );
      inset.querySelector("input")!.blur();
    }
  });
});
