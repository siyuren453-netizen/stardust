import { getReactI18nCache } from "gt-react";

import { isChineseLocale, readCustomLocale } from "./customLocale";
import { CUSTOM_MESSAGE_CONTEXT, customMessageSource } from "./customMessageSource";

// Unit tests can request Chinese without starting the browser's GT runtime.
const testCatalog =
  import.meta.env.MODE === "test" && import.meta.env.SSR
    ? (await import("./catalog")).zhCN
    : undefined;

function readTranslationCache() {
  try {
    return getReactI18nCache();
  } catch {
    // GT throws before initialization.
    return undefined;
  }
}

function chineseText(source: string): string {
  const target = readTranslationCache()?.lookupTranslation("zh", customMessageSource(source), {
    $context: CUSTOM_MESSAGE_CONTEXT,
    $format: "ICU",
  });
  if (typeof target === "string") {
    // The custom catalog escapes punctuation for GT; legacy copy uses plain {name} substitution.
    return target.replace(/''|'([{}])'/g, (_match, brace: string | undefined) => brace ?? "'");
  }
  return testCatalog && Object.hasOwn(testCatalog, source) ? testCatalog[source]! : source;
}

export type UiLocale = "zh-CN" | "en";
export function readUiLocale(): UiLocale {
  return readCustomLocale();
}
// Legacy custom copy follows the official language setting; user content is never translated.
export function uiText(
  source: string,
  values?: Readonly<Record<string, unknown>>,
  locale: UiLocale = readUiLocale(),
): string {
  const translated = locale === "zh-CN" ? chineseText(source) : source;
  if (!values) return translated;
  return translated.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  );
}

export function displayThreadTitle(title: string, locale: string = readUiLocale()): string {
  return title === "New thread" && isChineseLocale(locale)
    ? uiText("New thread title", undefined, "zh-CN")
    : title;
}
