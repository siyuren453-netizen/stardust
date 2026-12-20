import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  RuntimeRequestId,
} from "@t3tools/contracts";
import {
  type ApprovalTextPart,
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@t3tools/client-runtime/state/thread-requests";
import * as Haptics from "expo-haptics";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { PendingApproval } from "../../lib/threadActivity";
import { orderApprovalOptions } from "./pendingApprovalOrder";

export { orderApprovalOptions };

export interface PendingApprovalCardProps {
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const formattingLocale = useFormattingLocale();
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);

  const command = props.approval.requestKind === "command" && !props.approval.pushHooks;
  const defaultOptions = [
    {
      decision: "decline",
      label: gt("Decline", { $context: "verb, rejects the approval request" }),
    },
    { decision: "acceptForSession", label: gt("Allow for session") },
    { decision: "accept", label: gt("Approve") },
  ] satisfies ReadonlyArray<ProviderApprovalOption>;
  const orderedOptions = orderApprovalOptions(props.approval.options ?? defaultOptions);
  const warning = orderedOptions.find((option) => option.warning)?.warning;
  const canRespond = props.approval.responseCapability === "live";
  const disabled = !canRespond || props.respondingApprovalId === props.approval.requestId;
  const [explanationOpen, setExplanationOpen] = useState(false);
  const { pushHooks } = props.approval;
  const detail =
    !pushHooks && props.approval.detail ? approvalTextParts(props.approval.detail) : null;

  const renderOption = (option: ProviderApprovalOption) => {
    const isDecline = option.decision === "decline" || option.decision === "cancel";
    const isPrimary = option.decision === "accept";
    const buttonDisabled = disabled || !props.canOperateThread;
    const label = option.label?.trim()
      ? option.label
      : (defaultOptions.find((fallback) => fallback.decision === option.decision)?.label ??
        (option.decision === "cancel" ? gt("Cancel") : gt("Always allow")));
    return (
      <Pressable
        key={option.decision}
        testID={`approval-btn-${option.decision}`}
        accessibilityRole="button"
        disabled={buttonDisabled}
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
          void props.onRespond(props.approval.requestId, option.decision);
        }}
        style={({ pressed }) => ({
          minHeight: Platform.OS === "android" ? 48 : 44,
          minWidth: 0,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 999,
          flex: isDecline ? undefined : 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: isPrimary ? tokens.accent : isDecline ? undefined : tokens.sheet2,
          opacity: buttonDisabled ? 0.45 : pressed ? 0.82 : 1,
        })}
      >
        <Text
          style={{
            textAlign: "center",
            flexShrink: 1,
            fontSize: 17,
            fontWeight: "600",
            color: isPrimary ? tokens.accentFg : isDecline ? tokens.bad : tokens.t1,
          }}
        >
          {label}
        </Text>
      </Pressable>
    );
  };
  const allowOptions = orderedOptions.filter(
    (option) => option.decision !== "decline" && option.decision !== "cancel",
  );
  const declineOptions = orderedOptions.filter(
    (option) => option.decision === "decline" || option.decision === "cancel",
  );

  return (
    <View
      testID="pending-approval-card"
      style={{
        gap: 12,
        borderRadius: 16,
        backgroundColor: tokens.sheet,
        padding: 16,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <NeutralStatusMark kind="approval" appearance={themeAppearance} size={14} />
        <Text style={{ fontSize: 17, fontWeight: "600", color: tokens.t1 }}>
          {gt("Waiting for approval")}
        </Text>
      </View>

      {!command || props.approval.appName ? (
        <Text style={{ fontSize: 15, fontWeight: "600", color: tokens.t1 }}>
          {pushHooks
            ? m(PUSH_HOOKS_APPROVAL_QUESTION)
            : (props.approval.appName ?? props.approval.requestKind)}
        </Text>
      ) : null}

      {props.approval.reason ? (
        <Text testID="approval-reason" style={{ fontSize: 15, lineHeight: 20, color: tokens.t2 }}>
          {props.approval.reason}
        </Text>
      ) : null}

      {pushHooks ? (
        <View style={{ gap: 8 }}>
          {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder
            <View key={index} style={{ gap: 4 }}>
              <Text style={{ fontSize: 13, color: tokens.t3 }}>{row.label}</Text>
              <Text selectable style={{ fontSize: 15, color: tokens.t1 }}>
                {row.name ? `${row.name}  ` : null}
                <Text className="font-mono" style={{ fontSize: 15, color: tokens.t1 }}>
                  {row.code}
                </Text>
              </Text>
            </View>
          ))}
        </View>
      ) : detail ? (
        detail.hiddenLength > 0 ? (
          <View
            testID="approval-command-box"
            style={{ gap: 8, padding: 12, backgroundColor: tokens.sheet2, borderRadius: 8 }}
          >
            <ApprovalTextParts parts={detail.parts} />
            <Text style={{ fontSize: 13, color: tokens.t2 }}>
              {gt(
                "{count, plural, one {… {hidden} character in the middle is not shown.} other {… {hidden} characters in the middle is not shown.}} The text ends with:",
                {
                  count: detail.hiddenLength,
                  hidden: detail.hiddenLength.toLocaleString(formattingLocale),
                },
              )}
            </Text>
            <ApprovalTextParts parts={detail.tail} />
          </View>
        ) : (
          <View
            testID="approval-command-box"
            style={{
              borderRadius: 8,
              backgroundColor: tokens.sheet2,
              paddingHorizontal: 12,
              paddingVertical: 12,
            }}
          >
            <ApprovalTextParts parts={detail.parts} />
          </View>
        )
      ) : null}

      {props.approval.fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explanationOpen }}
          onPress={() => setExplanationOpen((open) => !open)}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: tokens.t2,
              textDecorationLine: "underline",
            }}
          >
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text style={{ marginTop: 4, fontSize: 13, lineHeight: 18, color: tokens.t3 }}>
              {fullAccessOverrideExplanation(props.approval.fullAccessOverride, m)}
            </Text>
          ) : null}
        </Pressable>
      ) : null}

      {!canRespond ? (
        <Text style={{ fontSize: 13, lineHeight: 18, color: tokens.t3 }}>
          <T>
            The provider process for this request is no longer available. Interrupt or restart the
            run to continue.
          </T>
        </Text>
      ) : null}

      {warning ? (
        <Text style={{ fontSize: 13, lineHeight: 18, color: tokens.bad }}>{warning}</Text>
      ) : null}

      <View testID="approval-actions-row" style={{ gap: 4 }}>
        {allowOptions.length > 0 ? (
          <View testID="approval-allow-actions" style={{ flexDirection: "row", gap: 8 }}>
            {allowOptions.map(renderOption)}
          </View>
        ) : null}
        {declineOptions.length > 0 ? (
          <View testID="approval-decline-actions">{declineOptions.map(renderOption)}</View>
        ) : null}
      </View>

      {!props.canOperateThread ? (
        <Text style={{ fontSize: 13, color: tokens.t3 }}>
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
    </View>
  );
}

function ApprovalTextParts(props: { readonly parts: ReadonlyArray<ApprovalTextPart> }) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance, themeVariables);
  return (
    <Text className="font-mono" style={{ fontSize: 15, lineHeight: 20, color: tokens.t1 }}>
      {props.parts.map((part, index) =>
        part.named ? (
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder
          <Text key={index} style={{ color: tokens.bad }}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
