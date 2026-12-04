#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A one-shot CI check; synchronous Node APIs keep it small.
// Fails when a committed GT catalog drifts from the source: `gt generate` would write a different
// en.json, or a locale catalog drifts from the generated or custom sources. Runs offline.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeUtil from "node:util";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { zhCN } from "../apps/web/src/i18n/catalog.ts";
import {
  CUSTOM_MESSAGE_CONTEXT,
  customMessageSource,
} from "../apps/web/src/i18n/customMessageSource.ts";

// Desktop only depends on gt-i18n, so the gt CLI hides `generate` there; its script adds it back.
// The gt CLI runs through Node because the `.bin/gt` shim is a shell script Windows cannot spawn.
const GENERATE: Record<string, readonly [string, ...string[]]> = {
  "apps/web": [process.execPath, "node_modules/gt/bin/main.js", "generate"],
  "apps/mobile": [process.execPath, "node_modules/gt/bin/main.js", "generate"],
  "apps/desktop": [process.execPath, "scripts/i18n-generate.mjs"],
};
const APPS = Object.keys(GENERATE);

type Catalog = Record<string, unknown>;
const readJson = (file: string) => JSON.parse(NodeFS.readFileSync(file, "utf8"));
const missingFrom = (from: Catalog, catalog: Catalog) =>
  Object.keys(from).filter((key) => !Object.hasOwn(catalog, key));
// Literal names that stay: the peer session label, the GNOME extension, and upstream's team.
const UPSTREAM_APP_NAME = /T3 Code(?! (?:·|SnapShots|团队))/;

const root = NodePath.resolve(import.meta.dirname, "..");
const problems: string[] = [];
const { hashMessage } = NodeModule.createRequire(
  import.meta.resolve("../apps/desktop/package.json"),
)("gt-i18n/internal");
// useUiText resolves these templates at runtime, outside GT's static extraction.
const customWebChinese = new Map(
  Object.entries(zhCN).map(([source, translated]) => [
    hashMessage(customMessageSource(source), { $context: CUSTOM_MESSAGE_CONTEXT, $format: "ICU" }),
    { source, translated: customMessageSource(translated), optional: source === translated },
  ]),
);

for (const [app, [command, ...args]] of Object.entries(GENERATE)) {
  const appDir = NodePath.join(root, app);
  const config = readJson(NodePath.join(appDir, "gt.config.json"));
  const catalogDir = NodePath.join(appDir, NodePath.dirname(config.files.gt.output));
  const source: Catalog = readJson(NodePath.join(catalogDir, `${config.defaultLocale}.json`));

  // Same scan as `vp run i18n:generate`, but it writes only the source catalog, to a temp dir.
  const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "i18n-check-"));
  try {
    const tmpConfig = NodePath.join(tmp, "gt.config.json");
    NodeFS.writeFileSync(
      tmpConfig,
      JSON.stringify({ ...config, locales: [], files: { gt: { output: `${tmp}/[locale].json` } } }),
    );
    const gt = NodeChildProcess.spawnSync(command, [...args, "--config", tmpConfig], {
      cwd: appDir,
      encoding: "utf8",
    });
    if (gt.status !== 0) {
      problems.push(`${app}: gt generate failed\n${gt.stdout}${gt.stderr}`);
      continue;
    }
    const generated: Catalog = readJson(NodePath.join(tmp, `${config.defaultLocale}.json`));
    for (const [key, text] of Object.entries(generated)) {
      if (!Object.hasOwn(source, key)) {
        problems.push(`${app}: ${key} ${JSON.stringify(text)} is missing from en.json`);
      } else if (!NodeUtil.isDeepStrictEqual(source[key], text)) {
        problems.push(
          `${app}: en.json has ${key} ${JSON.stringify(source[key])}, source says ${JSON.stringify(text)}`,
        );
      }
    }
    for (const key of missingFrom(source, generated)) {
      problems.push(`${app}: ${key} ${JSON.stringify(source[key])} in en.json is stale`);
    }
  } finally {
    NodeFS.rmSync(tmp, { recursive: true, force: true });
  }

  for (const locale of config.locales) {
    const catalog: Catalog = readJson(NodePath.join(catalogDir, `${locale}.json`));
    const customChinese = app === "apps/web" && locale === "zh";
    // A non-UTF-8 writer turns every non-ASCII letter into "?".
    for (const [key, text] of Object.entries(catalog)) {
      const lost =
        /\?\?/.test(String(text)) ||
        (String(text).includes("?") && !String(source[key] ?? "").includes("?"));
      if (lost) {
        problems.push(
          `${app}: ${locale}.json ${key} ${JSON.stringify(text)} lost its non-ASCII letters to "?"; rewrite the entry from a UTF-8 writer (Node or an editor), not a PowerShell redirect`,
        );
      }
    }
    if (locale === "zh") {
      for (const [key, text] of Object.entries(catalog)) {
        if (UPSTREAM_APP_NAME.test(JSON.stringify(text))) {
          problems.push(
            `${app}: zh.json ${key} ${JSON.stringify(text)} names the app T3 Code; Chinese copy calls it 微光`,
          );
        }
      }
    }
    for (const key of missingFrom(source, catalog)) {
      problems.push(`${app}: ${locale}.json is missing ${key} ${JSON.stringify(source[key])}`);
    }
    for (const key of missingFrom(catalog, source)) {
      if (!customChinese || !customWebChinese.has(key)) {
        problems.push(`${app}: ${locale}.json has ${key}, which en.json lacks`);
      }
    }
    if (customChinese) {
      for (const [key, entry] of customWebChinese) {
        if (catalog[key] === undefined && entry.optional) {
          continue;
        }
        if (catalog[key] !== entry.translated) {
          problems.push(
            `${app}: zh.json differs from the custom catalog for ${JSON.stringify(entry.source)}`,
          );
        }
      }
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(
    "\nSync the generated entries in every locale catalog, then run `vp run i18n:sync-web-custom` to write the web Chinese entries from src/i18n/catalog.ts back into zh.json.",
  );
  process.exitCode = 1;
} else {
  console.log(`i18n catalogs match the source in ${APPS.join(", ")}.`);
}
