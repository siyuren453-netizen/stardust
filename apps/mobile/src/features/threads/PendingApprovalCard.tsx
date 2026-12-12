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
import { Pressable, View } from "react-native";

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
    { decision: "accept", label: command ? gt("Run once") : gt("Allow once") },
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
          minHeight: 44,
          minWidth: 0,
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderRadius: 13,
          flex: isDecline ? undefined : 1,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: isPrimary ? tokens.accent : tokens.sheet2,
          opacity: buttonDisabled ? 0.45 : pressed ? 0.82 : 1,
        })}
      >
        <Text
          style={{
            textAlign: "center",
            flexShrink: 1,
            fontSize: 14,
            fontWeight: isPrimary ? "600" : "500",
            color: isPrimary ? tokens.accentFg : isDecline ? tokens.delText : tokens.t1,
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
        gap: 10,
        borderRadius: 22,
        backgroundColor: tokens.sheet,
        borderWidth: 1,
        borderColor: tokens.line,
        padding: 14,
        ...tokens.cardShadow,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
        <NeutralStatusMark kind="approval" appearance={themeAppearance} size={14} />
        <Text style={{ fontSize: 14, fontWeight: "600", color: tokens.t1 }}>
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
        <Text testID="approval-reason" style={{ fontSize: 13.5, lineHeight: 19, color: tokens.t2 }}>
          {props.approval.reason}
        </Text>
      ) : null}

      {pushHooks ? (
        <View style={{ gap: 6 }}>
          {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder
            <View key={index} style={{ gap: 2 }}>
              <Text style={{ fontSize: 12, color: tokens.t3 }}>{row.label}</Text>
              <Text selectable style={{ fontSize: 13.5, color: tokens.t1 }}>
                {row.name ? `${row.name}  ` : null}
                <Text className="font-mono" style={{ fontSize: 13.5, color: tokens.t1 }}>
                  {row.code}
                </Text>
              </Text>
            </View>
          ))}
        </View>
      ) : detail ? (
        detail.hiddenLength > 0 ? (
          <View testID="approval-command-box" style={{ gap: 6 }}>
            <ApprovalTextParts parts={detail.parts} />
            <Text style={{ fontSize: 12, color: tokens.t2 }}>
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
              borderRadius: 14,
              backgroundColor: tokens.sheet2,
              paddingHorizontal: 12,
              paddingVertical: 10,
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
              fontSize: 12,
              fontWeight: "600",
              color: tokens.t2,
              textDecorationLine: "underline",
            }}
          >
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text style={{ marginTop: 4, fontSize: 12, lineHeight: 17, color: tokens.t3 }}>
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
        <Text style={{ fontSize: 12, lineHeight: 17, color: tokens.delText }}>{warning}</Text>
      ) : null}

      <View testID="approval-actions-row" style={{ gap: 10, paddingTop: 2 }}>
        {allowOptions.length > 0 ? (
          <View testID="approval-allow-actions" style={{ flexDirection: "row", gap: 8 }}>
            {allowOptions.map(renderOption)}
          </View>
        ) : null}
        {declineOptions.length > 0 ? (
          <View
            testID="approval-decline-actions"
            style={{
              borderTopWidth: allowOptions.length > 0 ? 1 : 0,
              borderColor: tokens.line,
              paddingTop: allowOptions.length > 0 ? 10 : 0,
            }}
          >
            {declineOptions.map(renderOption)}
          </View>
        ) : null}
      </View>

      {!props.canOperateThread ? (
        <Text style={{ fontSize: 12, color: tokens.t3 }}>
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
    <Text className="font-mono" style={{ fontSize: 13.5, lineHeight: 19, color: tokens.t1 }}>
      {props.parts.map((part, index) =>
        part.named ? (
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder
          <Text key={index} style={{ color: tokens.delText }}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
