import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  extractLatestCodexQuotaSwitchNotice,
  formatCodexQuotaSwitchBannerCopy,
  isCodexQuotaSwitchNoticeActive,
  useCodexQuotaPoolText,
  type ExtractCodexQuotaSwitchNoticeInput,
} from "./codexQuotaPool";

export interface CodexQuotaSwitchNoticeBannerProps extends ExtractCodexQuotaSwitchNoticeInput {
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly onDismiss?: ((noticeId: string) => void) | undefined;
}

export function CodexQuotaSwitchNoticeBanner(props: CodexQuotaSwitchNoticeBannerProps) {
  const t = useCodexQuotaPoolText();
  const [dismissedNoticeId, setDismissedNoticeId] = useState<string | null>(null);

  const notice = extractLatestCodexQuotaSwitchNotice({
    runs: props.runs,
    turnItems: props.turnItems,
    messages: props.messages,
    providers: props.providers,
    currentModelSelection: props.currentModelSelection,
  });

  if (!isCodexQuotaSwitchNoticeActive(notice, props.currentModelSelection, dismissedNoticeId)) {
    return null;
  }

  const copy = formatCodexQuotaSwitchBannerCopy(notice, t);
  const isLimitTriggered = notice.reason === "quota_or_rate_limit";

  const handleDismiss = () => {
    void Haptics.selectionAsync();
    setDismissedNoticeId(notice.id);
    props.onDismiss?.(notice.id);
  };

  return (
    <View
      testID="codex-quota-switch-banner"
      className={
        isLimitTriggered
          ? "mx-3 mb-2 flex-row items-center gap-2 rounded-2xl border border-warning-border bg-warning px-3 py-2"
          : "mx-3 mb-2 flex-row items-center gap-2 rounded-2xl border border-border-subtle bg-card px-3 py-2"
      }
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <SymbolView
        name="arrow.left.arrow.right"
        size={13}
        tintColorClassName={isLimitTriggered ? "accent-warning-foreground" : "accent-primary"}
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          textRole="caption"
          numberOfLines={2}
          className={
            isLimitTriggered
              ? "font-t3-medium text-warning-foreground"
              : "font-t3-medium text-foreground"
          }
        >
          {copy.title}
        </AppText>
        <AppText textRole="micro" numberOfLines={2} className="text-foreground-muted">
          {copy.detail}
        </AppText>
      </View>

      <Pressable
        testID="codex-quota-switch-dismiss"
        accessibilityRole="button"
        accessibilityLabel={copy.dismissLabel}
        onPress={handleDismiss}
        hitSlop={8}
        className="shrink-0 rounded-full p-1 active:opacity-65"
      >
        <SymbolView name="xmark" size={12} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </View>
  );
}
