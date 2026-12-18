import type { ProviderDriverKind } from "@t3tools/contracts";
import { formatModelChoiceLabel } from "@t3tools/shared/model";

export type ModelEsque = {
  slug: string;
  name: string;
  shortName?: string | undefined;
  subProvider?: string | undefined;
  aliases?: ReadonlyArray<string> | undefined;
  isDefault?: boolean | undefined;
  badge?: "new" | undefined;
  isLegacy?: boolean | undefined;
  isUnavailable?: boolean | undefined;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stripLeadingQualifier(value: string, qualifier: string | null | undefined): string {
  const trimmedQualifier = qualifier?.trim();
  if (!trimmedQualifier) {
    return value;
  }

  const pattern = new RegExp(`^${escapeRegExp(trimmedQualifier)}(?:\\s*[.:/-]\\s*|\\s+)`, "iu");
  return value.replace(pattern, "").trim() || value;
}

export function getDisplayModelName(
  model: ModelEsque,
  options?: { preferShortName?: boolean },
): string {
  const name = options?.preferShortName && model.shortName ? model.shortName : model.name;
  const qualified = stripLeadingQualifier(name, model.subProvider);
  const label = formatModelChoiceLabel(qualified);
  return /^\d+(?:\.\d+)*$/u.test(label) ? qualified : label;
}

export function getTriggerDisplayModelName(
  model: ModelEsque,
  _driverKind?: ProviderDriverKind | null,
): string {
  return getDisplayModelName(model);
}
