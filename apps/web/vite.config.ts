// @effect-diagnostics nodeBuiltinImport:off - Vite build config plugin reads lucide-react's ESM export map once at build time.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import react from "@vitejs/plugin-react";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import compression from "compression";
import { playwright } from "vite-plus/test/browser-playwright";
import { defineProject, type TestProjectInlineConfiguration } from "vite-plus/test/config";
import "vite-plus/test/config";
import { defineConfig, type Connect, type Plugin } from "vite-plus";
import * as Hash from "effect/Hash";
import pkg from "./package.json" with { type: "json" };
import pdfjsPkg from "pdfjs-dist/package.json" with { type: "json" };

import { DEV_PROXIED_PATH_PREFIXES } from "@t3tools/shared/devProxy";
import { parseGlimmerChangelog } from "@t3tools/shared/glimmerReleaseNotes";

import { loadRepoEnv } from "../../scripts/lib/public-config";
import { resolveTaggedSourceVersion } from "../../scripts/lib/tagged-source-version";
import { thirdPartyLicensesPlugin } from "../../scripts/lib/third-party-licenses";
import { injectThemeBootData } from "./vite/themeBoot";
import { tailwindPlugins } from "./vite/tailwind";
import { warmBundledDevPlugin } from "./vite/warmBundledDev";

const repoEnv = loadRepoEnv();
Object.assign(process.env, repoEnv);

// Signal single-origin dev explicitly; loadRepoEnv can restore deleted URL keys from .env.
const isSingleOriginDev = process.env.T3CODE_SINGLE_ORIGIN_DEV === "1";

const port = Number(process.env.PORT ?? 5733);
const explicitHost = process.env.HOST?.trim();
const host = explicitHost || "localhost";
const configuredWsUrl = isSingleOriginDev ? undefined : process.env.VITE_WS_URL?.trim();
const configuredHttpUrl = isSingleOriginDev ? undefined : process.env.VITE_HTTP_URL?.trim();
const configuredReleaseChannel =
  process.env.T3CODE_BUILT_DEV === "1" ? "dev" : process.env.VITE_RELEASE_CHANNEL?.trim() || "";
const sourcemapEnv = process.env.T3CODE_WEB_SOURCEMAP?.trim().toLowerCase();

// `vp run dev --share --built` rebuilds on every change. The license manifest
// is about 2 s of each build, and nothing in that mode reads it.
const builtDev = process.env.T3CODE_BUILT_DEV === "1";

const bundledDevEnv = process.env.T3CODE_BUNDLED_DEV?.trim().toLowerCase();
const bundledDev = bundledDevEnv === "1" || bundledDevEnv === "true";

// Bundled dev and `build --watch` pass Rolldown `exclude` but not Vite's default `ignored`, so
// they watch node_modules. Those files are pnpm-store hardlinks shared by every worktree, so each
// `vp i` or worktree removal elsewhere rebuilds every long-running server and leaks native memory.
const rolldownWatchExclude = [/[\\/]node_modules[\\/]/];

const buildSourcemap: boolean | "hidden" =
  sourcemapEnv === "0" || sourcemapEnv === "false"
    ? false
    : sourcemapEnv === "hidden"
      ? "hidden"
      : true;

function sharedHeicDecoder(): Plugin {
  const decoder = "heic-to/csp";
  const proxyId = "\0shared-heic-decoder";
  return {
    name: "shared-heic-decoder",
    apply: "build",
    enforce: "pre",
    resolveId: {
      filter: { id: /^heic-to\/csp$/ },
      handler: () => proxyId,
    },
    async load(id) {
      if (id !== proxyId) return;
      const resolved = await this.resolve(decoder, import.meta.filename, { skipSelf: true });
      if (!resolved) this.error(`Could not resolve ${decoder}`);
      // Vite builds workers separately. The standalone ESM decoder can be emitted as the same
      // hashed asset in both builds, then imported on demand in either browser context.
      return `import decoderUrl from ${JSON.stringify(`${resolved.id}?url&no-inline`)};
export async function heicTo(options) {
  return (await import(/* @vite-ignore */ decoderUrl)).heicTo(options);
}`;
    },
  };
}

/** Ships only Simplified Chinese NotoSansSC in Office preview builds (-25.9 MB of TC/JP/KR/SerifSC OTFs). */
function slimOfficeCjkFonts(target: "main" | "worker" = "main"): Plugin {
  const virtualId = `\0slim-betteroffice-fonts-cjk-${target}`;
  return {
    name: `slim-office-cjk-fonts-${target}`,
    apply: "build",
    enforce: "pre",
    resolveId: {
      filter: { id: /^@betteroffice\/fonts-cjk$/ },
      handler: () => virtualId,
    },
    async load(id) {
      if (id !== virtualId) return;
      const resolved = await this.resolve("@betteroffice/fonts-cjk", import.meta.filename, {
        skipSelf: true,
      });
      if (!resolved) this.error("Could not resolve @betteroffice/fonts-cjk");
      const scFontPath = resolved.id
        .replaceAll("\\", "/")
        .replace(/\/dist\/[^/]+$/, "/assets/NotoSansSC-Regular.otf");
      return `import scFontUrl from ${JSON.stringify(`${scFontPath}?url&no-inline`)};
export const CJK_FONT_ASSET_URLS = {
  "NotoSansSC-Regular.otf": () => new URL(scFontUrl, import.meta.url),
};`;
    },
  };
}

/** Keeps English (source text) and zh.json in production builds while omitting unused locale chunks (~7 MB). */
function slimWebLocaleChunks(): Plugin {
  const unusedLocalePattern = /[/\\]src[/\\]i18n[/\\]translations[/\\](?!zh\.json$)[^/\\]+\.json$/;
  return {
    name: "slim-web-locale-chunks",
    apply: "build",
    enforce: "pre",
    load(id) {
      if (unusedLocalePattern.test(id)) {
        return "{}";
      }
      return;
    },
  };
}

function glimmerReleaseNotesPlugin(): Plugin {
  const virtualId = "virtual:glimmer-release-notes";
  const resolvedVirtualId = `\0${virtualId}`;
  const changelogPath = NodePath.resolve(import.meta.dirname, "../../GLIMMER_CHANGELOG.md");

  return {
    name: "stardust:glimmer-release-notes",
    resolveId(id) {
      if (id === virtualId) return resolvedVirtualId;
      return null;
    },
    load(id) {
      if (id !== resolvedVirtualId) return null;
      const raw = NodeFS.existsSync(changelogPath)
        ? NodeFS.readFileSync(changelogPath, "utf8")
        : "";
      const entries = parseGlimmerChangelog(raw, { maxEntries: 12 });
      return `export const glimmerReleaseNotes = ${JSON.stringify({ entries })};\n`;
    },
    configureServer(server) {
      server.watcher.add(changelogPath);
      server.watcher.on("change", (changedPath) => {
        if (NodePath.resolve(changedPath) !== changelogPath) return;
        const mod = server.moduleGraph.getModuleById(resolvedVirtualId);
        if (mod) {
          server.moduleGraph.invalidateModule(mod);
        }
      });
    },
  };
}

/**
 * Production web builds standardize on `@pierre/highlights` (`PREFERRED_HIGHLIGHTER = "highlights"`),
 * so `@pierre/diffs`'s Shiki backend and theme catalogs are unreachable in both main and worker bundles.
 */
function slimUnusedShikiInBuild(target: "main" | "worker" = "main"): Plugin {
  const stubShikiBackendId = `\0slim-pierre-shiki-backend-${target}`;
  const stubShikiCoreId = `\0slim-pierre-shiki-core-${target}`;
  const stubShikiLangsId = `\0slim-pierre-shiki-langs-${target}`;
  const stubShikiEmptyId = `\0slim-pierre-shiki-empty-${target}`;
  const stubPierreThemesId = `\0slim-pierre-themes-${target}`;
  const shikiBackendPattern =
    /[/\\]@pierre[/\\]diffs[/\\]dist[/\\](?:highlighter[/\\]backends[/\\]shiki|worker[/\\]shiki-[^/\\]+)\.js$/;
  const pierreImporterPattern = /[/\\]@pierre[/\\]diffs[/\\]/;

  return {
    name: `slim-unused-shiki-${target}`,
    apply: "build",
    enforce: "pre",
    resolveId(source, importer) {
      if (importer && pierreImporterPattern.test(importer)) {
        if (source === "shiki/core") return stubShikiCoreId;
        if (source === "shiki/langs") return stubShikiLangsId;
        if (source === "shiki/wasm" || source.startsWith("shiki/engine/")) return stubShikiEmptyId;
        if (source === "@pierre/theming/themes") return stubPierreThemesId;
        if (/shiki(?:-[^/\\]+)?\.js$/.test(source)) return stubShikiBackendId;
      }
      return null;
    },
    load(id) {
      if (id === stubShikiBackendId || shikiBackendPattern.test(id)) {
        return `export class ShikiHighlighter {
  static create() {
    throw new Error("Shiki highlighter is omitted from production builds; use highlights.");
  }
}`;
      }
      if (id === stubShikiCoreId) {
        return `export function normalizeTheme() {
  throw new Error("Shiki core is omitted from production builds.");
}
export function createCssVariablesTheme() {
  throw new Error("Shiki core is omitted from production builds.");
}`;
      }
      if (id === stubShikiLangsId) {
        return `export const bundledLanguages = {};`;
      }
      if (id === stubShikiEmptyId) {
        return `export default undefined;`;
      }
      if (id === stubPierreThemesId) {
        return `export const themes = { getTheme: () => undefined };`;
      }
      return null;
    },
  };
}

/**
 * Rewrites named `import { FooIcon } from "lucide-react"` in app source to direct icon ESM files
 * so `app-core` does not walk `lucide-react`'s barrel (`export * as icons`) into all ~1,900 icons.
 * `lucideIconByName.ts` still namespace-imports `"lucide-react"` inside its own lazy chunk.
 */
function directLucideIconImports(): Plugin {
  const namedImportPattern = /\bimport\s*\{([^}]+)\}\s*from\s*["']lucide-react["']\s*;?/g;
  let esmDir = "";
  let exportToFile: Map<string, string> | null = null;

  function loadExportMap(): Map<string, string> | null {
    if (exportToFile !== null) return exportToFile;
    const barrelPath = NodePath.resolve(
      import.meta.dirname,
      "node_modules/lucide-react/dist/esm/lucide-react.js",
    );
    if (!NodeFS.existsSync(barrelPath)) return null;
    esmDir = NodePath.dirname(barrelPath).replaceAll("\\", "/");
    const source = NodeFS.readFileSync(barrelPath, "utf8");
    const map = new Map<string, string>();
    const reExportPattern = /export\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g;
    for (const match of source.matchAll(reExportPattern)) {
      const specifiers = match[1]!;
      const relFile = match[2]!.replace(/^\.\//, "");
      for (const part of specifiers.split(",")) {
        const aliasMatch = /^\s*default\s+as\s+([A-Za-z0-9_$]+)\s*$/.exec(part);
        if (aliasMatch) {
          map.set(aliasMatch[1]!, `${esmDir}/${relFile}`);
        }
      }
    }
    exportToFile = map;
    return map;
  }

  return {
    name: "stardust:direct-lucide-icon-imports",
    apply: "build",
    transform(code, id) {
      if (
        !code.includes("lucide-react") ||
        /[\\/]node_modules[\\/]/.test(id) ||
        /[\\/]lucideIconByName\.ts$/.test(id)
      ) {
        return null;
      }
      const map = loadExportMap();
      if (!map || map.size === 0) return null;

      let changed = false;
      const next = code.replace(namedImportPattern, (fullMatch, specifierList: string) => {
        const directLines: string[] = [];
        const fallbackSpecs: string[] = [];
        for (const rawPart of specifierList.split(",")) {
          const trimmed = rawPart.trim();
          if (!trimmed) continue;
          if (/^type\s+/.test(trimmed)) {
            fallbackSpecs.push(trimmed);
            continue;
          }
          const asMatch = /^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/.exec(trimmed);
          if (!asMatch) {
            fallbackSpecs.push(trimmed);
            continue;
          }
          const imported = asMatch[1]!;
          const local = asMatch[2] ?? imported;
          const targetFile = map.get(imported);
          if (targetFile) {
            directLines.push(`import ${local} from ${JSON.stringify(targetFile)};`);
            changed = true;
          } else {
            fallbackSpecs.push(trimmed);
          }
        }
        if (directLines.length === 0) return fullMatch;
        if (fallbackSpecs.length > 0) {
          directLines.push(`import { ${fallbackSpecs.join(", ")} } from "lucide-react";`);
        }
        return directLines.join("\n");
      });
      return changed ? { code: next, map: null } : null;
    },
  };
}

/** Shares one hashed `@pierre/highlights` WASM payload between the main bundle and diff worker. */
function sharedPierreHighlightsWasm(target: "main" | "worker" = "main"): Plugin {
  const proxyId = `\0shared-pierre-highlights-wasm-${target}`;
  const wasmModulePattern = /[/\\]@pierre[/\\]highlights[/\\]dist[/\\]highlights\.wasm\.mjs$/;
  let resolvedWasmPath: string | null = null;

  return {
    name: `shared-pierre-highlights-wasm-${target}`,
    apply: "build",
    enforce: "pre",
    async resolveId(source, importer) {
      if (
        source !== "./highlights.wasm.mjs" ||
        !importer ||
        !/[/\\]@pierre[/\\]highlights[/\\]/.test(importer)
      ) {
        return null;
      }
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (!resolved || !wasmModulePattern.test(resolved.id)) return null;
      resolvedWasmPath = resolved.id;
      return proxyId;
    },
    load(id) {
      if (id !== proxyId || !resolvedWasmPath) return null;
      return `import wasmUrl from ${JSON.stringify(`${resolvedWasmPath}?url&no-inline`)};
const mod = await import(/* @vite-ignore */ wasmUrl);
export default mod.default;`;
    },
  };
}

const unitTestProject = {
  extends: true,
  test: {
    name: "unit",
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["src/**/*.browser.test.{ts,tsx}"],
    hookTimeout: 15_000,
    testTimeout: 15_000,
    setupFiles: [
      "../../packages/shared/src/testing/longTempDir.ts",
      "../../packages/shared/src/testing/providerEnv.ts",
      "../../packages/shared/src/testing/gitEnv.ts",
    ],
  },
} satisfies TestProjectInlineConfiguration;

// Hash checkout paths to ports 20000-23999; Vitest's fixed port collides under inherited strictPort.
// Stay below ephemeral ranges: Windows reserves Hyper-V/WSL blocks there and EACCES is not skipped.
const browserTestApiPort = 20_000 + ((Hash.string(import.meta.dirname) >>> 0) % 4_000);

const diagnosticPages = new WeakSet<object>();
const browserTestProject = {
  extends: true,
  // Pre-bundle lazy browser and worker dependencies to avoid mid-run reloads.
  optimizeDeps: {
    include: [
      "vite-plus/test/browser",
      "@base-ui/react/autocomplete",
      "@effect/vitest",
      "@pierre/diffs/ssr",
      "effect/testing",
      "saxes",
      "@betteroffice/docx/editor",
      "@betteroffice/docx/layout",
      "@betteroffice/docx/layout/render",
      "@betteroffice/docx/yrs",
      "@betteroffice/fonts",
      "@betteroffice/pptx",
      "@betteroffice/xlsx",
      "@betteroffice/xlsx/headless",
      "fast-xml-parser",
      "entities",
      "dompurify",
      "heic-to/csp",
      "jszip",
      "pdfjs-dist",
      "sql.js",
      "tiff",
    ],
  },
  test: {
    name: "browser",
    ...(process.env.CI ? {} : { maxWorkers: 4, sequence: { groupOrder: 1 } }),
    include: ["src/**/*.browser.test.{ts,tsx}"],
    hookTimeout: 15_000,
    testTimeout: 15_000,
    setupFiles: ["./test/browserSetup.ts"],
    api: { port: browserTestApiPort, strictPort: false },
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        ...(process.env.VITE_STARDUST_FIX_SHOTS
          ? { contextOptions: { deviceScaleFactor: 2 } }
          : {}),
        launchOptions: process.env.T3_BROWSER_NET_LOG
          ? { args: [`--log-net-log=${process.env.T3_BROWSER_NET_LOG}`] }
          : {},
      }),
      instances: [{ browser: "chromium" }],
      screenshotFailures: false,
      commands: {
        // Playwright's mouse outlives each test, so whatever mounts under its last
        // position starts hovered. test/browserSetup.ts parks it off the page before each test.
        resetPointer: async ({ page }) => {
          if (process.env.T3_BROWSER_DIAGNOSTICS === "1" && !diagnosticPages.has(page)) {
            diagnosticPages.add(page);
            const diagnostic = (event: string, detail = "") =>
              console.info("[browser-lifecycle]", event, detail);
            page.on("close", () => diagnostic("page-close"));
            page.on("crash", () => diagnostic("page-crash"));
            page.on("framenavigated", (frame) => {
              if (!frame.parentFrame())
                diagnostic("main-navigation", new URL(frame.url()).pathname);
            });
            page.on("websocket", (socket) => {
              socket.on("close", () => diagnostic("socket-close", new URL(socket.url()).pathname));
              socket.on("socketerror", (error) => diagnostic("socket-error", error));
            });
            page.on("console", (message) => {
              if (message.text().startsWith("[vite]")) diagnostic("vite", message.text());
            });
            diagnostic("attached", new URL(page.url()).pathname);
          }
          await page.mouse.move(-1, -1);
        },
        // A press held across a render: userEvent only offers whole clicks.
        pointerDown: async ({ page }) => {
          await page.mouse.down();
        },
        pointerUp: async ({ page }) => {
          await page.mouse.up();
        },
      },
    },
  },
} satisfies TestProjectInlineConfiguration;

function resolveDevProxyTarget(
  backendPort: string | undefined,
  wsUrl: string | undefined,
): string | undefined {
  const port = Number(backendPort?.trim());
  if (Number.isInteger(port) && port > 0) {
    return `http://localhost:${port}/`;
  }

  // dev:desktop connects directly to the backend; derive its target from the explicit WebSocket URL.
  if (!wsUrl) {
    return undefined;
  }

  try {
    const url = new URL(wsUrl);
    if (url.protocol === "ws:") {
      url.protocol = "http:";
    } else if (url.protocol === "wss:") {
      url.protocol = "https:";
    }
    url.pathname = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

const devProxyTarget = resolveDevProxyTarget(process.env.T3CODE_PORT, configuredWsUrl);

// Brotli quality 5 encodes in hundreds of ms; default quality 11 would replace transfer stalls with encode stalls.
function devCompressionPlugin(): Plugin {
  return {
    name: "t3code:dev-compression",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(
        compression({
          brotli: { params: { [NodeZlib.constants.BROTLI_PARAM_QUALITY]: 5 } },
        }) as unknown as Connect.NextHandleFunction,
      );
    },
  };
}

// A static import cycle between chunks can run a chunk before the values it imports exist,
// which blanks the app at boot. Fail the build instead of shipping it.
function chunkCycleGuardPlugin(): Plugin {
  return {
    name: "t3code:chunk-cycle-guard",
    apply: "build",
    generateBundle(_options, bundle) {
      const done = new Set<string>();
      const visit = (fileName: string, path: string[]) => {
        if (done.has(fileName)) return;
        const start = path.indexOf(fileName);
        if (start !== -1) {
          this.error(`Chunk import cycle: ${[...path.slice(start), fileName].join(" -> ")}`);
        }
        const chunk = bundle[fileName];
        if (chunk?.type !== "chunk") return;
        for (const imported of chunk.imports) visit(imported, [...path, fileName]);
        done.add(fileName);
      };
      for (const fileName of Object.keys(bundle)) visit(fileName, []);
    },
  };
}

// Bundled dev never evicts emitted files from memory (vitejs/vite#23781), so hashed names keep
// a copy of every changed chunk from every rebuild. Fixed names overwrite the previous copy.
function bundledDevStableNamesPlugin(): Plugin {
  return {
    name: "t3code:bundled-dev-stable-names",
    apply: "serve",
    outputOptions: (options) => ({
      ...options,
      chunkFileNames: "assets/[name].js",
      assetFileNames: "assets/[name][extname]",
    }),
  };
}

const webMainModule = /[/\\]apps[/\\]web[/\\]src[/\\]main\.tsx$/;
const webMainStyles = /[/\\]apps[/\\]web[/\\]src[/\\]index\.css$/;

const vendorChunkGroups = [
  {
    name: "vendor-react",
    test: /[/\\]node_modules[/\\](react|react-dom|scheduler)[/\\]/,
    priority: 40,
  },
  { name: "vendor-effect", test: /[/\\]node_modules[/\\](effect|@effect)[/\\]/, priority: 35 },
  { name: "vendor-router", test: /[/\\]node_modules[/\\]@tanstack[/\\]/, priority: 30 },
  {
    name: "vendor-lucide-shared",
    test: /[/\\]node_modules[/\\]lucide-react[/\\]dist[/\\]esm[/\\]icons[/\\](?!index\.js)/,
    minShareCount: 3,
    priority: 26,
  },
  {
    name: "vendor-ui",
    test: /[/\\]node_modules[/\\](@base-ui|@floating-ui|clsx|tailwind-merge|class-variance-authority|gt-react|zustand)[/\\]/,
    priority: 25,
  },
];

function bootModulePreloadPlugin(bootDependencies: Set<string>): Plugin {
  return {
    name: "stardust:boot-modulepreload",
    apply: "build",
    buildEnd(error) {
      // The HTML entry imports main dynamically to catch boot errors, so Rolldown's $initial tag
      // does not describe the graph we preload. Follow static edges from main before chunking.
      bootDependencies.clear();
      if (error) return;
      const main = [...this.getModuleIds()].find((id) => webMainModule.test(id));
      if (!main) return;
      const visit = (id: string) => {
        if (bootDependencies.has(id)) return;
        const module = this.getModuleInfo(id);
        if (!module || module.isEntry) return;
        bootDependencies.add(id);
        for (const imported of module.importedIds) visit(imported);
      };
      visit(main);
      bootDependencies.delete(main);
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        const mainChunk = Object.values(bundle).find(
          (item) =>
            item.type === "chunk" &&
            typeof item.facadeModuleId === "string" &&
            webMainModule.test(item.facadeModuleId),
        );
        if (!mainChunk || mainChunk.type !== "chunk") return html;

        const jsFiles = new Set<string>();
        const cssFiles = new Set<string>();
        const walk = (fileName: string) => {
          if (jsFiles.has(fileName)) return;
          const item = bundle[fileName];
          if (!item || item.type !== "chunk") return;
          jsFiles.add(fileName);
          const importedCss = (item as { viteMetadata?: { importedCss?: Set<string> } })
            .viteMetadata?.importedCss;
          if (importedCss) {
            for (const css of importedCss) cssFiles.add(css);
          }
          for (const imp of item.imports) walk(imp);
        };
        walk(mainChunk.fileName);

        const tags: Array<{
          tag: string;
          attrs: Record<string, string | boolean>;
          injectTo: "head";
        }> = [];
        for (const css of cssFiles) {
          const href = `/${css}`;
          if (html.includes(`href="${href}"`)) continue;
          tags.push({
            tag: "link",
            attrs: { rel: "preload", as: "style", crossorigin: true, href },
            injectTo: "head",
          });
        }
        for (const js of jsFiles) {
          const href = `/${js}`;
          if (html.includes(`href="${href}"`) || html.includes(`src="${href}"`)) continue;
          tags.push({
            tag: "link",
            attrs: { rel: "modulepreload", crossorigin: true, href },
            injectTo: "head",
          });
        }
        return { html, tags };
      },
    },
  };
}

// Allow Tailnet hosts for sharing; Tailscale-controlled DNS prevents attacker rebinding.
const configuredAllowedHosts = (process.env.T3CODE_DEV_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter((entry) => entry.length > 0);
const allowedHosts = [".ts.net", ...configuredAllowedHosts];

export default defineConfig(({ command }) => {
  const bootDependencies = new Set<string>();
  // `vp dev` and `--built` dev pair this client with a server run from source, which reports the
  // manifest version. Only a production build is paired with a packed server.
  const configuredAppVersion =
    process.env.APP_VERSION?.trim() ||
    (command === "build" && !builtDev
      ? resolveTaggedSourceVersion(`${import.meta.dirname}/../..`, pkg.version)
      : pkg.version);
  return {
    run: {
      tasks: {
        // A local tsbuildinfo is leftover build state, not a typecheck input.
        typecheck: {
          command: "effect-tsgo tsrs --noEmit",
          cache: { input: [{ auto: true }, "!*.tsbuildinfo"] },
        },
      },
    },
    assetsInclude: ["**/*.wasm"],
    plugins: [
      sharedHeicDecoder(),
      glimmerReleaseNotesPlugin(),
      slimOfficeCjkFonts(),
      slimWebLocaleChunks(),
      slimUnusedShikiInBuild("main"),
      sharedPierreHighlightsWasm("main"),
      directLucideIconImports(),
      bootModulePreloadPlugin(bootDependencies),
      { name: "stardust:theme-boot", transformIndexHtml: (html) => injectThemeBootData(html) },
      devCompressionPlugin(),
      chunkCycleGuardPlugin(),
      builtDev
        ? undefined
        : thirdPartyLicensesPlugin({
            bundleName: "web",
            configFile: new URL("../../third-party-licenses.config.json", import.meta.url),
            packageManifests: [
              { bundle: "web", path: new URL("./package.json", import.meta.url) },
              { bundle: "server", path: new URL("../server/package.json", import.meta.url) },
              { bundle: "desktop", path: new URL("../desktop/package.json", import.meta.url) },
            ],
          }),
      tanstackRouter({ autoCodeSplitting: true }),
      react({ compiler: true }),
      tailwindPlugins(bundledDev),
      warmBundledDevPlugin(),
      bundledDev ? bundledDevStableNamesPlugin() : undefined,
    ],
    optimizeDeps: {
      include: [
        "@clerk/clerk-js",
        "@clerk/react/internal",
        "@pierre/diffs",
        "@pierre/diffs/edit",
        "@pierre/diffs/react",
        "@pierre/diffs/worker/worker.js",
        "effect/Array",
        "effect/Order",
        "react-dom/client",
      ],
    },
    define: {
      "import.meta.env.VITE_WS_URL": JSON.stringify(configuredWsUrl ?? ""),
      // Override .env URLs with empty values in single-origin dev so clients use window.location.origin.
      "import.meta.env.VITE_HTTP_URL": JSON.stringify(configuredHttpUrl ?? ""),
      "import.meta.env.VITE_RELEASE_CHANNEL": JSON.stringify(configuredReleaseChannel),
      "import.meta.env.APP_VERSION": JSON.stringify(configuredAppVersion),
    },
    resolve: {
      tsconfigPaths: true,
      dedupe: ["react", "react-dom"],
    },
    experimental: {
      bundledDev,
    },
    server: {
      host,
      port,
      strictPort: true,
      allowedHosts,
      // Warm the module graph before first request to avoid serial import transforms over tailnet.
      // Bundled dev ignores this; warmBundledDevPlugin handles it there.
      warmup: {
        clientFiles: ["./src/main.tsx"],
      },
      watch: { exclude: rolldownWatchExclude },
      ...(devProxyTarget
        ? {
            // Share prefixes with the backend catch-all so the proxy and 404 lists cannot drift.
            proxy: Object.fromEntries(
              DEV_PROXIED_PATH_PREFIXES.map((prefix) => [
                prefix,
                {
                  target: devProxyTarget,
                  // Keep the client's Host: OAuth metadata, cookie Origin checks and DPoP proofs
                  // all compare against the URL the client used.
                  changeOrigin: false,
                  ...(prefix === "/ws" || prefix === "/api" ? { ws: true } : {}),
                },
              ]),
            ),
          }
        : {}),
      // Electron needs an explicit HMR host; elsewhere derive it from page origin for Tailscale/LAN.
      ...(explicitHost
        ? {
            hmr: {
              protocol: "ws",
              host: explicitHost,
              clientPort: port,
            },
          }
        : {}),
    },
    // Tailwind needs devSourcemap to avoid Rolldown SOURCEMAP_BROKEN on sourcemapped builds.
    css: {
      devSourcemap: buildSourcemap !== false,
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      manifest: true,
      sourcemap: buildSourcemap,
      ...(builtDev ? { watch: { exclude: rolldownWatchExclude } } : {}),
      rolldownOptions: {
        output: {
          // Group startup dependencies separately so a shared chunk cannot pull lazy routes into boot.
          ...(bundledDev
            ? {}
            : {
                codeSplitting: {
                  minSize: 20_000,
                  groups: [
                    ...vendorChunkGroups.map((group) => ({
                      ...group,
                      test: (id: string) => bootDependencies.has(id) && group.test.test(id),
                      priority: group.priority + 50,
                    })),
                    {
                      name: "app-core",
                      test: (id) => bootDependencies.has(id) && !webMainStyles.test(id),
                      includeDependenciesRecursively: false,
                      priority: 50,
                    },
                    ...vendorChunkGroups.map((group) => ({ ...group, name: `${group.name}-lazy` })),
                    {
                      name: "vendor-clerk-lazy",
                      test: /[/\\]node_modules[/\\]@clerk[/\\]/,
                      priority: 32,
                    },
                    {
                      name: "vendor-pierre-words-lazy",
                      test: /[/\\]node_modules[/\\]@pierre[/\\]words[/\\]/,
                      priority: 24,
                    },
                    {
                      name: "composer-editor",
                      test: /[/\\]node_modules[/\\](?:@tiptap|prosemirror-|linkifyjs)[/\\]/,
                      priority: 22,
                    },
                    {
                      name: "StardustParticles",
                      test: /[/\\]apps[/\\]web[/\\]src[/\\]components[/\\]chat[/\\](?:StardustParticles\.tsx|stardustParticlesCanvas\.ts)$/,
                      includeDependenciesRecursively: false,
                      minSize: 0,
                      priority: 20,
                    },
                    {
                      name: "app-lazy-shared",
                      test: /[/\\](?:packages[/\\](?:contracts|shared)[/\\]|packages[/\\]client-runtime[/\\]src[/\\](?!(?:device|zip)[/\\])|apps[/\\]web[/\\]src[/\\](?:composerDraft[/\\]|components[/\\]ui[/\\](?!calendar)|hooks[/\\]|lib[/\\](?!lucideIconByName|syntaxHighlighting|incrementalHighlighting|diffRendering|readableSyntaxTheme)|state[/\\]|environments[/\\]|i18n[/\\]|rpc[/\\]|cloud[/\\](?!ConnectOnboarding|RelayClientInstall|useCloudLinkController)|custom[/\\](?:i18n[/\\]|(?:customEventsClient|customHttpClient|ergonomicsPreferences|personalPreferences|multiHostEnvironments|activeComposerRegistry|pet[/\\]petPreferences)\.ts$)))/,
                      minShareCount: 2,
                      priority: 15,
                    },
                  ],
                },
              }),
          // PDF.js resolves decoder modules and ICC data relative to wasmUrl.
          assetFileNames: (asset) =>
            asset.originalFileNames.some((path) => /[/\\]pdfjs-dist[/\\]wasm[/\\]/.test(path))
              ? `assets/pdfjs-${pdfjsPkg.version}/[name][extname]`
              : "assets/[name]-[hash][extname]",
        },
      },
    },
    worker: {
      format: "es",
      plugins: () => [
        sharedHeicDecoder(),
        slimOfficeCjkFonts("worker"),
        slimUnusedShikiInBuild("worker"),
        sharedPierreHighlightsWasm("worker"),
      ],
    },
    test: {
      projects: [defineProject(unitTestProject), defineProject(browserTestProject)],
    },
  };
});
