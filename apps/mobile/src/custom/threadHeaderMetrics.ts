import { useGT } from "gt-react-native";
import { deriveMobileContextLiquidState } from "./contextLiquid";
import { buildThreadQuotaOverview } from "./threadQuota";

const ANTIGRAVITY_QUOTA_MODEL_NAMES = {
  claude: "Claude",
  gpt: "GPT",
  gemini: "Gemini",
};

function providerLabel(
  driver: string | null,
  shortLabel: string,
  model: string | null | undefined,
) {
  if (driver === "claudeAgent") return "Claude";
  if (driver === "codex") return "Codex";
  if (driver === "antigravity") {
    const normalized = model?.trim().toLowerCase() ?? "";
    if (normalized.startsWith("claude-")) return ANTIGRAVITY_QUOTA_MODEL_NAMES.claude;
    if (normalized.startsWith("gpt-")) return ANTIGRAVITY_QUOTA_MODEL_NAMES.gpt;
    return ANTIGRAVITY_QUOTA_MODEL_NAMES.gemini;
  }
  return shortLabel;
}

export function useThreadHeaderMetricsText() {
  const gt = useGT();
  return {
    contextPercent: (percent: number) => gt("Context {percent}%", { percent }),
    contextLabel: (label: string) => gt("Context {label}", { label }),
    quotaPlaceholder: `${gt("Quota")} –`,
  };
}

export function buildThreadHeaderMetrics(input: {
  readonly serverConfig:
    | Pick<
        Parameters<typeof buildThreadQuotaOverview>[0],
        "providers" | "settings" | "usageLimitSources"
      >
    | null
    | undefined;
  readonly activeSelection: Parameters<typeof buildThreadQuotaOverview>[0]["activeSelection"];
  readonly projection: Parameters<typeof deriveMobileContextLiquidState>[0];
  readonly hostLabel?: string | null;
  readonly iosHostLabel?: string | null;
  readonly text: ReturnType<typeof useThreadHeaderMetricsText>;
  readonly now: number;
  readonly connected: boolean;
  readonly quotaText: Parameters<typeof buildThreadQuotaOverview>[0]["t"];
}) {
  const overview = buildThreadQuotaOverview({
    providers: input.serverConfig?.providers ?? [],
    settings: input.serverConfig?.settings,
    usageLimitSources: input.serverConfig?.usageLimitSources,
    activeSelection: input.activeSelection,
    now: input.now,
    connected: input.connected,
    t: input.quotaText,
  });
  const card = overview.activeCard;
  const quota =
    card?.headlinePercent != null
      ? `${providerLabel(card.driver, card.shortLabel, input.activeSelection?.model)} ${card.headlinePercent}%`
      : null;
  const context = deriveMobileContextLiquidState(input.projection);
  const contextText = context.hasData
    ? context.displayPercent != null
      ? input.text.contextPercent(context.displayPercent)
      : context.compactLabel
        ? input.text.contextLabel(context.compactLabel)
        : null
    : null;
  return {
    quota,
    context: contextText,
    subtitle: [quota, contextText, input.hostLabel].filter(Boolean).join(" · "),
    iosSubtitle: [
      quota ?? input.text.quotaPlaceholder,
      contextText ?? input.text.contextLabel("–"),
      input.iosHostLabel ?? input.hostLabel,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
