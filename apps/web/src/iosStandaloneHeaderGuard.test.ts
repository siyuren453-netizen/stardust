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
    expect(swJs).toMatch(
      /\^\\\/assets\\\/\.\+-\[\\w-\]\{8,16\}\\\.\(\?:js\|css\|woff2\|woff\|ttf\|bcmap\|svg\|png\|webp\|wasm\)\$/,
    );
    expect(swJs).toContain("event.waitUntil(cacheWorkPromise)");
    expect(swJs).toContain("PRUNE_EVERY_N_WRITES");
    expect(swJs).toContain("activePrunePromise");
    expect(swJs).not.toContain("index.html");
    expect(swJs).not.toContain("/api/");
  });

  it("only enables renotify for a nonempty push tag", () => {
    const swJs = NodeFS.readFileSync(NodePath.join(WEB_ROOT, "public/sw.js"), "utf8");
    const shown: NotificationOptions[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    const worker = {
      registration: {
        showNotification: (_: string, options: NotificationOptions) => shown.push(options),
      },
      addEventListener(type: string, callback: (event: unknown) => void) {
        listeners.set(type, callback);
      },
    };
    const evaluate = new Function("self", swJs) as (self: typeof worker) => void;
    evaluate(worker);
    for (const tag of [undefined, "  ", "  task  "]) {
      listeners.get("push")!({ data: { json: () => ({ tag }) }, waitUntil: () => {} });
    }
    expect(shown).toHaveLength(3);
    expect(shown[0]).not.toHaveProperty("renotify");
    expect(shown[1]).not.toHaveProperty("renotify");
    expect(shown[2]).toMatchObject({ tag: "task", renotify: true });
  });

  it("matches 8-16 char hashed assets including ttf/bcmap, wraps cache writes in waitUntil, and throttles single-flight cache pruning", async () => {
    const swJs = NodeFS.readFileSync(NodePath.join(WEB_ROOT, "public/sw.js"), "utf8");
    const listeners = new Map<string, (event: unknown) => void>();
    const storedEntries = new Map<string, unknown>();
    for (let i = 0; i < 260; i += 1) {
      storedEntries.set(`https://app.example.test/assets/seed-${i}-abcdefgh.js`, { seed: i });
    }

    let keysCallCount = 0;
    let releaseFirstKeysScan = () => {};
    const firstKeysScanGate = new Promise<void>((resolve) => {
      releaseFirstKeysScan = resolve;
    });
    const deletedKeys: string[] = [];

    const mockCache = {
      match: async (request: { readonly url: string }) => storedEntries.get(request.url),
      put: async (request: { readonly url: string }, response: unknown) => {
        storedEntries.set(request.url, response);
      },
      keys: async () => {
        keysCallCount += 1;
        if (keysCallCount === 1) {
          await firstKeysScanGate;
        }
        return Array.from(storedEntries.keys()).map((url) => ({ url }));
      },
      delete: async (key: { readonly url: string }) => {
        deletedKeys.push(key.url);
        return storedEntries.delete(key.url);
      },
    };

    const mockCaches = {
      open: async () => mockCache,
      keys: async () => [],
      delete: async () => true,
    };

    const mockSelf = {
      location: { origin: "https://app.example.test" },
      skipWaiting: async () => undefined,
      clients: {
        claim: async () => undefined,
        matchAll: async () => [],
      },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
    };

    const mockFetch = async () => ({
      ok: true,
      type: "basic",
      clone() {
        return { ok: true, type: "basic" };
      },
    });

    const evaluateSw = new Function("self", "caches", "fetch", swJs) as (
      swSelf: typeof mockSelf,
      swCaches: typeof mockCaches,
      swFetch: typeof mockFetch,
    ) => void;
    evaluateSw(mockSelf, mockCaches, mockFetch);

    const onFetch = listeners.get("fetch");
    expect(onFetch).toBeDefined();

    const dispatchFetch = (url: string) => {
      let respondPromise: Promise<unknown> | null = null;
      const waitUntilPromises: Array<Promise<unknown>> = [];
      onFetch!({
        request: { method: "GET", url },
        respondWith(promise: Promise<unknown>) {
          respondPromise = promise;
        },
        waitUntil(promise: Promise<unknown>) {
          waitUntilPromises.push(promise);
        },
      });
      return { respondPromise, waitUntilPromises };
    };

    // Non-matching paths (HTML, API, 7-char hash, 17-char hash, cross-origin) are ignored.
    expect(dispatchFetch("https://app.example.test/index.html").respondPromise).toBeNull();
    expect(
      dispatchFetch("https://app.example.test/api/custom/personal-sync").respondPromise,
    ).toBeNull();
    expect(
      dispatchFetch("https://app.example.test/assets/short-abcdefg.js").respondPromise,
    ).toBeNull();
    expect(
      dispatchFetch("https://app.example.test/assets/toolong-12345678901234567.js").respondPromise,
    ).toBeNull();
    expect(
      dispatchFetch("https://other.example.test/assets/font-abcdefgh.ttf").respondPromise,
    ).toBeNull();

    // Matching 8..16 char hashes including ttf & bcmap are cached inside waitUntil; first 9 writes do NOT scan cache.keys().
    const assetPaths = [
      "/assets/Inter-12345678.ttf",
      "/assets/Adobe-GB1-UCS2-abcdef123456.bcmap",
      "/assets/chunk-1234567890abcdef.js",
      "/assets/style-a1b2c3d4e5.css",
      "/assets/icon-1234567890.svg",
      "/assets/hero-123456789012.webp",
      "/assets/logo-abcdefghij.png",
      "/assets/font-12345678.woff2",
      "/assets/pdfium-1234567890ab.wasm",
    ];
    for (const pathname of assetPaths) {
      const { respondPromise, waitUntilPromises } = dispatchFetch(
        `https://app.example.test${pathname}`,
      );
      expect(respondPromise).not.toBeNull();
      expect(waitUntilPromises).toHaveLength(1);
      await respondPromise;
      await Promise.all(waitUntilPromises);
    }
    expect(keysCallCount).toBe(0);

    // 10th write triggers the throttled prune inside waitUntil.
    const tenth = dispatchFetch("https://app.example.test/assets/tenth-1234567890.js");
    expect(tenth.respondPromise).not.toBeNull();
    expect(tenth.waitUntilPromises).toHaveLength(1);
    await tenth.respondPromise;

    // Wait a tick so cache.put resolves and prune enters cache.keys().
    await Promise.resolve();
    await Promise.resolve();
    expect(keysCallCount).toBe(1);

    // 10 more writes while the first prune is still in flight share the single-flight prune lock (no concurrent cache.keys() scan).
    const concurrentWaitUntils: Array<Promise<unknown>> = [...tenth.waitUntilPromises];
    for (let i = 0; i < 10; i += 1) {
      const req = dispatchFetch(`https://app.example.test/assets/burst-${i}-12345678.js`);
      await req.respondPromise;
      concurrentWaitUntils.push(...req.waitUntilPromises);
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(keysCallCount).toBe(1);

    // Release the single-flight prune and confirm all waitUntil promises settle and excess entries were pruned.
    releaseFirstKeysScan();
    await Promise.all(concurrentWaitUntils);
    expect(deletedKeys.length).toBeGreaterThanOrEqual(10);
  });
});
