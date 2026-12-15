import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  formatModelSelectionEffort,
  REASONING_EFFORT_OPTION_IDS,
} from "@t3tools/client-runtime/state/thread-execution";
import type { ServerProviderModel } from "@t3tools/contracts";

import { getDisplayModelName } from "../components/chat/providerIconUtils";
import { threadModelName } from "~/lib/humanizeModelSlug";

export function shortModelName(raw: string | null | undefined): string | null {
  return raw?.trim() ? threadModelName(raw) : null;
}

export function extractModelEffort(
  selection: EnvironmentThreadShell["modelSelection"] | null | undefined,
): string | null {
  const options = selection?.options;
  if (!options || options.length === 0) return null;
  for (const option of options) {
    if (
      REASONING_EFFORT_OPTION_IDS.includes(option.id) &&
      typeof option.value === "string" &&
      option.value.trim().length > 0
    ) {
      return option.value.trim();
    }
  }
  return null;
}

const EFFORT_LABELS: Readonly<Record<string, string>> = {
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
};

export function panoramicModelPresentation(
  selection: EnvironmentThreadShell["modelSelection"] | null | undefined,
  models: readonly ServerProviderModel[] = [],
) {
  const raw = selection?.model;
  const model = models.find(
    (entry) => entry.slug === raw || (raw !== undefined && entry.aliases?.includes(raw)),
  );
  const effort = extractModelEffort(selection);
  return {
    modelDisplayName: model ? getDisplayModelName(model) : shortModelName(raw),
    effortLabel:
      (selection && model
        ? formatModelSelectionEffort({ ...selection, model: model.slug }, models)
        : null) ?? (effort ? (EFFORT_LABELS[effort] ?? null) : null),
  };
}
