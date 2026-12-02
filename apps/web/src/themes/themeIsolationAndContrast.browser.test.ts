import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import "~/components/chat/composerV9.css";
import "~/components/usage/costTokensV9.css";
import "~/components/usage/limitsV9.css";
import "~/components/usage/usagePresentation.css";
import { applyThemePalette } from "~/themePalette";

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

function applyThemeMode(
  themeId: "stardust" | "apple" | "ink" | "pine" | "graphite",
  appearance: "light" | "dark",
) {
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
    expect(stardustLightRoot.getPropertyValue("--glimmer-bg").trim().toLowerCase()).toBe("#eef1f6");
    expect(stardustLightRoot.getPropertyValue("--glimmer-desk").trim().toLowerCase()).toBe(
      "#fcfcfd",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-sub").trim().toLowerCase()).toBe(
      "#f3f5f9",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-sub-header").trim().toLowerCase()).toBe(
      "#eaeef5",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-raise").trim().toLowerCase()).toBe(
      "#edf1f7",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-pick").trim().toLowerCase()).toBe(
      "#ffffff",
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
      "#0066cc",
    );
    expect(stardustLightRoot.getPropertyValue("--glimmer-t3").trim().toLowerCase()).toBe("#5e6674");
    expect(stardustLightRoot.getPropertyValue("--glimmer-t4").trim().toLowerCase()).toBe("#8891a0");
    expect(getComputedStyle(lv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#0071e3");
    expect(getComputedStyle(ctv9).getPropertyValue("--ac").trim().toLowerCase()).toBe("#0071e3");

    applyThemeMode("stardust", "dark");
    const stardustDarkRoot = getComputedStyle(root);
    expect(stardustDarkRoot.getPropertyValue("--glimmer-bg").trim().toLowerCase()).toBe("#0c0d10");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-desk").trim().toLowerCase()).toBe(
      "#13151a",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-sub").trim().toLowerCase()).toBe("#101216");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-warn").trim().toLowerCase()).toBe(
      "#fbbf24",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-bad").trim().toLowerCase()).toBe("#f97066");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-lamp-text").trim().toLowerCase()).toBe(
      "#3b9eff",
    );
    expect(stardustDarkRoot.getPropertyValue("--glimmer-t3").trim().toLowerCase()).toBe("#858e9e");
    expect(stardustDarkRoot.getPropertyValue("--glimmer-t4").trim().toLowerCase()).toBe("#555e6e");

    for (const themeId of ["ink", "pine", "graphite"] as const) {
      for (const appearance of ["light", "dark"] as const) {
        applyThemeMode(themeId, appearance);
        const rootPrimary = getComputedStyle(root).getPropertyValue("--primary").trim();
        const lv9Ac = getComputedStyle(lv9).getPropertyValue("--ac").trim();
        const ctv9Ac = getComputedStyle(ctv9).getPropertyValue("--ac").trim();
        expect(lv9Ac).toBe(rootPrimary);
        expect(ctv9Ac).toBe(rootPrimary);
        expect(lv9Ac.toLowerCase()).not.toBe("#0071e3");
        expect(lv9Ac.toLowerCase()).not.toBe("#3b9eff");
        expect(lv9Ac.toLowerCase()).not.toBe("#ff5a1f");
        expect(ctv9Ac.toLowerCase()).not.toBe("#ff5a1f");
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

  it("renders Gallery Porcelain 4-tier light separation for code blocks, user bubbles, and floating composer without regressing dark mode", () => {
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
      <div data-slot="composer-shell">
        <div data-slot="composer-host">
          <input type="text" />
        </div>
      </div>
    `;
    document.body.append(host);
    using _cleanup = { [Symbol.dispose]: () => host.remove() };

    const codeblock = host.querySelector<HTMLElement>(".chat-markdown-codeblock")!;
    const codeHeader = host.querySelector<HTMLElement>(".chat-markdown-codeblock-header")!;
    const userBubble = host.querySelector<HTMLElement>("[data-user-message-bubble]")!;
    const composerHost = host.querySelector<HTMLElement>('[data-slot="composer-host"]')!;
    const composerInput = host.querySelector<HTMLInputElement>("input")!;

    applyThemeMode("stardust", "light");
    expect(getComputedStyle(codeblock).backgroundColor).toBe("rgb(243, 245, 249)");
    expect(getComputedStyle(codeHeader).backgroundColor).toBe("rgb(234, 238, 245)");
    expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(237, 241, 247)");
    expect(getComputedStyle(userBubble).boxShadow).toContain("inset");
    expect(getComputedStyle(composerHost).backgroundColor).toBe("rgb(255, 255, 255)");
    composerHost.style.transition = "none";
    composerInput.focus();
    expect(getComputedStyle(composerHost).boxShadow).toContain("0, 113, 227, 0.44");

    applyThemeMode("stardust", "dark");
    expect(getComputedStyle(codeblock).backgroundColor).toBe("rgb(16, 18, 22)");
    expect(getComputedStyle(codeHeader).backgroundColor).toBe("rgb(16, 18, 22)");
    expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(30, 34, 42)");
    expect(getComputedStyle(userBubble).boxShadow).toBe("none");
  });
});
