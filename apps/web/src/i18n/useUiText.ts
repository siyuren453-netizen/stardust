import { useLocale } from "gt-react";

import { chineseDuration } from "./conversationLabel";
import { isChineseLocale } from "./customLocale";
import { uiText } from "./index";

/** Custom terms use GT's reactive locale and shipped catalog, with no remote translation. */
export function useUiText() {
  const locale = isChineseLocale(useLocale()) ? "zh-CN" : "en";
  return (source: string, values?: Readonly<Record<string, unknown>>) => {
    if (
      locale === "zh-CN" &&
      values &&
      Object.hasOwn(values, "duration") &&
      /^(Worked for|Continued for|You stopped after) /.test(source)
    ) {
      values = { ...values, duration: chineseDuration(String(values.duration)) };
    }
    return uiText(source, values, locale);
  };
}
