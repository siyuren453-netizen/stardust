import { formatTokensCompact } from "@t3tools/shared/usageFormat";
import { readUiLocale } from "~/i18n";

export function formatTokens(value: number): string {
  return formatTokensCompact(value, readUiLocale());
}
