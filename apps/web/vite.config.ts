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

// bootstrap.ts dynamically imports ./main so boot errors stay catchable; preload
// main's static JS/CSS graph in index.html so WAN/Funnel clients fetch them in
// parallel with bootstrap instead of waiting a full extra round trip.
function bootModulePreloadPlugin(): Plugin {
  return {
    name: "stardust:boot-modulepreload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        const mainChunk = Object.values(bundle).find(
          (item) =>
            item.type === "chunk" &&
            typeof item.facadeModuleId === "string" &&
            /[\\/]src[\\/]main\.tsx$/.test(item.facadeModuleId),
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
      slimOfficeCjkFonts(),
      slimWebLocaleChunks(),
      bootModulePreloadPlugin(),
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
          // Consolidate tiny shared boot chunks so remote/mobile clients do not fan out into
          // 200+ micro-requests over high-RTT tunnels, while keeping heavy lazy routes split.
          ...(bundledDev
            ? {}
            : {
                codeSplitting: {
                  groups: [
                    {
                      name: "vendor-react",
                      test: /[/\\]node_modules[/\\](react|react-dom|scheduler)[/\\]/,
                      priority: 40,
                    },
                    {
                      name: "vendor-effect",
                      test: /[/\\]node_modules[/\\](effect|@effect)[/\\]/,
                      priority: 35,
                    },
                    {
                      name: "vendor-router",
                      test: /[/\\]node_modules[/\\]@tanstack[/\\]/,
                      priority: 30,
                    },
                    {
                      name: "vendor-ui",
                      test: /[/\\]node_modules[/\\](@base-ui|lucide-react|@floating-ui|clsx|tailwind-merge|class-variance-authority|gt-react|zustand)[/\\]/,
                      priority: 25,
                    },
                    {
                      name: "app-core",
                      test: /[/\\](?:packages[/\\](?:contracts|shared)[/\\]|packages[/\\]client-runtime[/\\]src[/\\](?!(?:device|zip)[/\\])|apps[/\\]web[/\\]src[/\\](?:components[/\\]ui[/\\](?!calendar)|hooks[/\\]|lib[/\\]|state[/\\]|environments[/\\]|i18n[/\\]|rpc[/\\]))/,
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
    worker: { format: "es", plugins: () => [sharedHeicDecoder(), slimOfficeCjkFonts("worker")] },
    test: {
      projects: [defineProject(unitTestProject), defineProject(browserTestProject)],
    },
  };
});
