import * as Haptics from "expo-haptics";
import { useSyncExternalStore } from "react";
import { Modal, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { usePhoneControlCopy } from "./phoneControlCopy";
import {
  getPendingPhoneControlApprovals,
  resolvePhoneControlApproval,
  subscribePhoneControlApprovals,
} from "./phoneControlGuard";
import { triggerPhoneControlEmergencyStop } from "./phoneControlSettings";

export function PhoneControlApprovalModal() {
  const t = usePhoneControlCopy();
  const pending = useSyncExternalStore(
    subscribePhoneControlApprovals,
    getPendingPhoneControlApprovals,
    getPendingPhoneControlApprovals,
  );
  const current = pending[0];

  if (!current) {
    return null;
  }

  const isSensitive = !current.allowTaskGrant;
  const extraCount = pending.length - 1;

  const handleApprove = () => {
    void Haptics.selectionAsync();
    resolvePhoneControlApproval(current.id, "approved");
  };

  const handleApproveTask30m = () => {
    void Haptics.selectionAsync();
    resolvePhoneControlApproval(current.id, "approved", { grantTask30m: true });
  };

  const handleDeny = () => {
    void Haptics.selectionAsync();
    resolvePhoneControlApproval(current.id, "denied");
  };

  const handleEmergencyStop = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    triggerPhoneControlEmergencyStop();
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleDeny}
    >
      <View className="flex-1 items-center justify-center bg-black/50 px-5">
        <View
          className="w-full max-w-[380px] gap-4 rounded-3xl border border-border-subtle bg-sheet p-5"
          style={{ borderWidth: StyleSheet.hairlineWidth }}
        >
          <View className="flex-row items-center gap-3">
            <View
              className={cn(
                "size-10 items-center justify-center rounded-2xl",
                isSensitive ? "bg-danger/15" : "bg-primary/15",
              )}
            >
              <SymbolView
                name={isSensitive ? "exclamationmark.shield" : "iphone"}
                size={20}
                tintColorClassName={isSensitive ? "accent-danger-foreground" : "accent-primary"}
                type="monochrome"
              />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-t3-semibold text-base text-foreground">
                {t("Phone Control Confirmation")}
              </Text>
              <View className="flex-row flex-wrap items-center gap-1.5">
                <View
                  className={cn(
                    "rounded-full px-2 py-0.5",
                    isSensitive ? "bg-danger/15" : "bg-primary/15",
                  )}
                >
                  <Text
                    className={cn(
                      "text-2xs font-t3-medium",
                      isSensitive ? "text-danger-foreground" : "text-primary-text",
                    )}
                  >
                    {isSensitive ? t("Sensitive Action") : t("Action Request")}
                  </Text>
                </View>
                {extraCount > 0 ? (
                  <Text className="text-2xs text-foreground-muted">
                    {t("+{count} more pending", { count: extraCount })}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>

          <View className="gap-2.5 rounded-2xl bg-grouped-card px-3.5 py-3">
            <DetailRow label={t("Caller")} value={current.callerLabel} />
            {current.foregroundApp ? (
              <DetailRow label={t("Foreground App")} value={current.foregroundApp} mono />
            ) : null}
            {current.verifiedTarget ? (
              <DetailRow label={t("Screen Element")} value={current.verifiedTarget} />
            ) : null}
            <DetailRow label={t("Action")} value={current.summary} />
            <DetailRow label={t("Target")} value={current.detail} mono />
            {current.reason ? <DetailRow label={t("Purpose")} value={current.reason} /> : null}
            {current.verificationWarning ? (
              <DetailRow
                label={t("Screen verification note")}
                value={current.verificationWarning}
              />
            ) : null}
          </View>

          <View className="gap-2">
            <Button label={t("Allow Once")} tone="primary" fullWidth onPress={handleApprove} />
            {current.allowTaskGrant ? (
              <Button
                label={t("Allow for This Task (30 min)")}
                icon="timer"
                tone="secondary"
                fullWidth
                onPress={handleApproveTask30m}
              />
            ) : null}
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Button label={t("Deny")} tone="secondary" fullWidth onPress={handleDeny} />
              </View>
              <View className="flex-1">
                <Button
                  label={t("Emergency Stop")}
                  tone="danger"
                  fullWidth
                  onPress={handleEmergencyStop}
                />
              </View>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function DetailRow(props: {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}) {
  return (
    <View className="gap-0.5">
      <Text className="text-2xs font-t3-medium text-foreground-muted">{props.label}</Text>
      <Text
        selectable
        numberOfLines={3}
        className={cn(
          "text-sm text-foreground",
          props.mono ? "font-mono text-xs" : "font-t3-medium",
        )}
      >
        {props.value}
      </Text>
    </View>
  );
}
