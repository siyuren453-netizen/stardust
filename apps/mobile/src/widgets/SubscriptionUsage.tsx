import { HStack, ProgressView, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  containerBackground,
  environment,
  fixedSize,
  font,
  foregroundStyle,
  frame,
  layoutPriority,
  lineLimit,
  progressViewStyle,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { SubscriptionUsageSnapshot as SubscriptionUsageProps } from "./subscriptionUsageSnapshot";

type UsageConfiguration = {
  codexPeriod?: "auto" | "session" | "weekly";
  claudePeriod?: "auto" | "session" | "weekly";
};

function SubscriptionUsage(
  props: SubscriptionUsageProps,
  widgetEnvironment: WidgetEnvironment<UsageConfiguration> & {
    showsContainerBackground?: boolean;
  },
) {
  "widget";
  // The extension evaluates this function without the app's module scope.
  const family = widgetEnvironment.widgetFamily;
  // Gallery snapshots can render an old timeline entry after it has expired.
  const now = Math.max(widgetEnvironment.date?.getTime() ?? 0, Date.now());
  const accessory = family === "accessoryRectangular";
  const compact =
    family === "systemSmall" || accessory || widgetEnvironment.levelOfDetail === "simplified";
  const dense = family === "systemSmall" || family === "systemMedium";
  const limit = family === "systemExtraLarge" ? 6 : family === "systemLarge" ? 4 : 2;
  const monochrome =
    widgetEnvironment.widgetRenderingMode !== "fullColor" || widgetEnvironment.isLuminanceReduced;
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : widgetEnvironment.colorScheme === "dark"
        ? "dark"
        : "light";
  // StandBy can remove the card even in full color; text must then follow the host.
  const palette =
    !accessory && !monochrome && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  // Glimmer Chinese fallback until the app publishes its first snapshot in the UI language.
  const text = props.text ?? {
    refresh: "打开微光以刷新",
    noSessionLimit: "未报告会话限制",
    noWeeklyLimit: "未报告每周限制",
    subscriptionRemaining: "订阅剩余",
    percentLeft: "剩余 {remaining}%",
    windowPercentLeft: "{window} · 剩余 {remaining}%",
    notApplicable: "不适用",
    openApp: "打开微光",
    noLimits: "没有可用的订阅限制。",
    asOf: "截至 {time}",
    tapToConnect: "点按以在微光中连接",
    providerAccessibility: "{provider}，{detail}。",
    windowAccessibility: "{provider}，{window}，剩余 {remaining}%。{reset}。{detail}。",
    moreInApp: {} as Record<string, string>,
  };
  const providers = props.providers ?? [
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Codex", detail: "打开微光以连接", windows: [], expiresAt: 0 },
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Claude", detail: "打开微光以连接", windows: [], expiresAt: 0 },
  ];
  const gridTwoByTwo =
    !compact && (family === "systemLarge" || family === "systemExtraLarge") && providers.length > 2;
  const effectiveLimit =
    gridTwoByTwo && family === "systemLarge"
      ? 2
      : family === "systemMedium" && providers.length > 2
        ? 2
        : limit;
  const columns = providers.map((provider) => {
    const stale = provider.windows.length > 0 && now >= provider.expiresAt;
    const period =
      provider.name === "Claude"
        ? (widgetEnvironment.configuration?.claudePeriod ?? "auto")
        : provider.name === "Codex"
          ? (widgetEnvironment.configuration?.codexPeriod ?? "auto")
          : "auto";
    const windows = stale
      ? []
      : provider.windows.filter((window) => period === "auto" || window.kind === period);
    const primaryWindows = windows.filter((window) => window.kind !== "third_party");
    const tightestCandidates = primaryWindows.length > 0 ? primaryWindows : windows;
    const tightest = tightestCandidates.reduce<(typeof windows)[number] | undefined>(
      (result, window) => (!result || window.remaining < result.remaining ? window : result),
      undefined,
    );
    const compactWindows = [
      primaryWindows.find((window) => window.kind === "session"),
      primaryWindows.find((window) => window.kind === "weekly"),
    ].filter((window) => window !== undefined);
    const shown =
      accessory || widgetEnvironment.levelOfDetail === "simplified"
        ? tightest
          ? [tightest]
          : []
        : family === "systemSmall" && compactWindows.length > 0
          ? compactWindows
          : period === "auto" && compactWindows.length > 0
            ? [
                ...compactWindows,
                ...windows.filter((window) => !compactWindows.includes(window)),
              ].slice(0, effectiveLimit)
            : windows.slice(0, effectiveLimit);
    const detail = stale
      ? text.refresh
      : period !== "auto" && windows.length === 0 && provider.windows.length > 0
        ? period === "session"
          ? text.noSessionLimit
          : text.noWeeklyLimit
        : provider.detail;
    const hiddenCount =
      (period === "auto" ? (provider.totalWindows ?? windows.length) : windows.length) -
      effectiveLimit;
    const providerTint =
      provider.colors?.[appearance] ?? (provider.name === "Claude" ? "#d97757" : "#8e8e93");
    const barModifiers = [
      progressViewStyle("linear"),
      frame({ height: 4 }),
      ...(monochrome ? [] : [tint(providerTint)]),
    ];
    if (accessory) {
      return (
        <VStack
          key={provider.name}
          alignment="leading"
          spacing={2}
          modifiers={[
            accessibilityElement("ignore"),
            accessibilityLabel(
              tightest
                ? text.windowAccessibility
                    .replace("{provider}", provider.name)
                    .replace("{window}", tightest.label)
                    .replace("{remaining}", String(tightest.remaining))
                    .replace("{reset}", tightest.reset)
                    .replace("{detail}", provider.detail)
                : text.providerAccessibility
                    .replace("{provider}", provider.name)
                    .replace("{detail}", detail),
            ),
          ]}
        >
          <HStack spacing={4}>
            <Text
              modifiers={[
                font({ textStyle: "caption", weight: "semibold" }),
                lineLimit(1),
                foregroundStyle(primary),
              ]}
            >
              {provider.name}
              {tightest ? ` · ${tightest.label}` : ""}
            </Text>
            <Spacer />
            <Text
              modifiers={[
                font({ textStyle: "caption", weight: "semibold" }),
                lineLimit(1),
                layoutPriority(1),
                foregroundStyle(primary),
              ]}
            >
              {tightest
                ? text.percentLeft.replace("{remaining}", String(tightest.remaining))
                : period !== "auto" && !stale && provider.windows.length > 0
                  ? text.notApplicable
                  : text.openApp}
            </Text>
          </HStack>
          {tightest ? (
            <ProgressView value={tightest.remaining / 100} modifiers={barModifiers} />
          ) : null}
        </VStack>
      );
    }
    return (
      <VStack
        key={provider.name}
        alignment="leading"
        spacing={dense ? 1 : compact ? 2 : 4}
        modifiers={[
          frame({ maxWidth: Infinity, alignment: "leading" }),
          fixedSize({ horizontal: false, vertical: true }),
        ]}
      >
        <Text
          modifiers={[
            font({ textStyle: compact ? "caption" : "headline", weight: "bold" }),
            lineLimit(1),
            foregroundStyle(primary),
          ]}
        >
          {provider.name}
        </Text>
        {!compact || shown.length === 0 ? (
          <Text
            modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}
          >
            {detail === text.subscriptionRemaining ? " " : detail}
          </Text>
        ) : null}
        {shown.map((window) => (
          <VStack
            key={window.label}
            alignment="leading"
            spacing={dense ? 1 : 2}
            modifiers={[
              accessibilityElement("ignore"),
              accessibilityLabel(
                text.windowAccessibility
                  .replace("{provider}", provider.name)
                  .replace("{window}", window.label)
                  .replace("{remaining}", String(window.remaining))
                  .replace("{reset}", window.reset)
                  .replace("{detail}", provider.detail),
              ),
            ]}
          >
            <HStack spacing={4}>
              <Text
                modifiers={[
                  font({ textStyle: compact || dense ? "caption2" : "caption" }),
                  foregroundStyle(secondary),
                  lineLimit(1),
                ]}
              >
                {window.label}
              </Text>
              <Spacer />
              <Text
                modifiers={[
                  font({
                    textStyle: compact || dense ? "caption2" : "caption",
                    weight: "semibold",
                  }),
                  lineLimit(1),
                  layoutPriority(1),
                  foregroundStyle(
                    window.remaining <= 10 && !monochrome
                      ? (palette?.danger ??
                          (widgetEnvironment.colorScheme === "light" ? "#dc2626" : "#fca5a5"))
                      : primary,
                  ),
                ]}
              >
                {text.percentLeft.replace("{remaining}", String(window.remaining))}
              </Text>
            </HStack>
            <ProgressView value={window.remaining / 100} modifiers={barModifiers} />
            {!compact ? (
              <Text modifiers={[font({ size: 10 }), foregroundStyle(secondary), lineLimit(1)]}>
                {window.reset}
              </Text>
            ) : null}
          </VStack>
        ))}
        {!compact && !stale && hiddenCount > 0 ? (
          <Text
            modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}
          >
            {/* oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text */}
            {text.moreInApp[String(hiddenCount)] ?? `微光中还有 ${hiddenCount} 个`}
          </Text>
        ) : null}
      </VStack>
    );
  });
  return (
    <VStack
      alignment="leading"
      spacing={accessory || dense ? 2 : 6}
      modifiers={[
        ...(props.url ? [widgetURL(props.url)] : []),
        ...(palette
          ? [
              containerBackground(palette.background, "widget"),
              environment("colorScheme", appearance),
            ]
          : []),
      ]}
    >
      {providers.length === 0 ? (
        <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary)]}>
          {text.noLimits}
        </Text>
      ) : compact ? (
        <VStack alignment="leading" spacing={accessory || dense ? 4 : 8}>
          {columns}
        </VStack>
      ) : gridTwoByTwo ? (
        <VStack alignment="leading" spacing={10}>
          {Array.from({ length: Math.ceil(columns.length / 2) }, (_, rowIndex) => (
            <HStack
              key={providers[rowIndex * 2]?.name ?? `r-${providers.length}`}
              alignment="top"
              spacing={12}
            >
              {columns.slice(rowIndex * 2, rowIndex * 2 + 2)}
            </HStack>
          ))}
        </VStack>
      ) : (
        <HStack alignment="top" spacing={providers.length > 2 ? 10 : 16}>
          {columns}
        </HStack>
      )}
      {!accessory ? <Spacer /> : null}
      {!accessory ? (
        <Text
          modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}
        >
          {props.checkedAt
            ? text.asOf.replace(
                "{time}",
                new Date(props.checkedAt).toLocaleString(props.locale, {
                  hour: "numeric",
                  minute: "2-digit",
                  month: "short",
                  day: "numeric",
                }),
              )
            : text.tapToConnect}
        </Text>
      ) : null}
    </VStack>
  );
}

export default createWidget("SubscriptionUsage", SubscriptionUsage);
