import { useGT } from "gt-react-native";
import { deriveMobileContextLiquidState } from "./contextLiquid";
import { buildThreadQuotaOverview, type ThreadQuotaConfig } from "./threadQuota";

export function useThreadHeaderMetricsText() {
  const gt = useGT();
  return {
    contextPercent: (percent: number) => gt("Context {percent}%", { percent }),
    contextLabel: (label: string) => gt("Context {label}", { label }),
    remainingQuota: (remaining: number) => gt("{remaining}% left", { remaining }),
    quotaPlaceholder: `${gt("Quota")} –`,
  };
}

export function buildThreadHeaderMetrics(input: {
  readonly serverConfig: ThreadQuotaConfig | null | undefined;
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
      ? `${card.shortLabel} ${input.text.remainingQuota(card.headlinePercent)}`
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
      contextText,
      input.iosHostLabel ?? input.hostLabel,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
