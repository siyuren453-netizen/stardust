#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A one-shot maintainer script; synchronous Node APIs keep it small.
// `gt generate` drops the web Chinese entries that come from src/i18n/catalog.ts, because useUiText
// resolves them at runtime. Run this after it to write them back into zh.json.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { zhCN } from "../apps/web/src/i18n/catalog.ts";
import {
  CUSTOM_MESSAGE_CONTEXT,
  customMessageSource,
} from "../apps/web/src/i18n/customMessageSource.ts";

const file = NodePath.resolve(import.meta.dirname, "../apps/web/src/i18n/translations/zh.json");
const { hashMessage } = NodeModule.createRequire(
  import.meta.resolve("../apps/desktop/package.json"),
)("gt-i18n/internal");
const catalog: Record<string, unknown> = JSON.parse(NodeFS.readFileSync(file, "utf8"));
let written = 0;
for (const [source, translated] of Object.entries(zhCN)) {
  if (source === translated) continue;
  const key = hashMessage(customMessageSource(source), {
    $context: CUSTOM_MESSAGE_CONTEXT,
    $format: "ICU",
  });
  const value = customMessageSource(translated);
  if (catalog[key] !== value) {
    catalog[key] = value;
    written += 1;
  }
}
NodeFS.writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`Wrote ${written} custom Chinese entries into apps/web zh.json.`);
