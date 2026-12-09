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
import { T, useGT, useLocale, useMessages } from "gt-react-native";
import { type ComponentRef, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import { isChineseLocale } from "../../custom/codexQuotaPool";
import { formatNaturalRelativeTime } from "../../custom/quotaPaceModel";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useNowMinuteMs } from "../../lib/clock";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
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
  const locale = useLocale();
  const zh = isChineseLocale(locale);
  const gt = useGT();
  const m = useMessages();
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);

  const rawOptions: ReadonlyArray<ProviderApprovalOption> = props.approval.options ?? [
    {
      decision: "decline",
      label: gt("Decline", { $context: "verb, rejects the approval request" }),
    },
    { decision: "acceptForSession", label: gt("Allow for session") },
    {
      decision: "accept",
      label: props.approval.requestKind === "command" ? gt("Run once") : gt("Allow once"),
    },
  ];
  const orderedOptions = orderApprovalOptions(rawOptions);
  const now = useNowMinuteMs(true);
  const createdMs = Date.parse(props.approval.createdAt);
  const relativeTimeLabel = formatNaturalRelativeTime(createdMs, now, zh);
  const command = props.approval.requestKind === "command" && !props.approval.pushHooks;
  const warning = orderedOptions.find((option) => option.warning)?.warning;
  const canRespond = props.approval.responseCapability === "live";
  const disabled = !canRespond || props.respondingApprovalId === props.approval.requestId;
  const [explanationOpen, setExplanationOpen] = useState(false);
  const { pushHooks } = props.approval;
  const detail =
    !pushHooks && props.approval.detail ? approvalTextParts(props.approval.detail) : null;

  const buttonLabelOf = (option: ProviderApprovalOption): string => {
    if (option.decision === "decline") {
      return gt("Decline", { $context: "verb, rejects the approval request" });
    }
    if (option.decision === "acceptForSession") {
      return gt("Allow for session");
    }
    if (option.decision === "accept") {
      return command ? gt("Run once") : gt("Allow once");
    }
    return option.label;
  };

  return (
    <View
      testID="pending-approval-card"
      style={{
        gap: 10,
        borderRadius: 22,
        backgroundColor: tokens.sheet,
        borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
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
        <View style={{ flex: 1 }} />
        <Text style={[GLIMMER_TABULAR_NUM_STYLE, { fontSize: 12, color: tokens.t3 }]}>
          {relativeTimeLabel}
        </Text>
      </View>

      {!command || props.approval.appName ? (
        <Text style={{ fontSize: 15, fontWeight: "600", color: tokens.t1 }}>
          {pushHooks
            ? m(PUSH_HOOKS_APPROVAL_QUESTION)
            : (props.approval.appName ?? props.approval.requestKind)}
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
          <View style={{ gap: 6 }}>
            <ApprovalTextScroll parts={detail.parts} />
            <Text style={{ fontSize: 12, color: tokens.t2 }}>
              {gt(
                "{count, plural, one {… {hidden} character in the middle is not shown.} other {… {hidden} characters in the middle is not shown.}} The text ends with:",
                {
                  count: detail.hiddenLength,
                  hidden: detail.hiddenLength.toLocaleString(formattingLocale),
                },
              )}
            </Text>
            <ApprovalTextScroll parts={detail.tail} fromEnd />
          </View>
        ) : (
          <View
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

      {props.approval.reason ? (
        <Text style={{ fontSize: 12.5, lineHeight: 18, color: tokens.t2 }}>
          {props.approval.reason}
        </Text>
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

      {/* Unified horizontal 3-button row: 拒绝 (gray bg, red text) / 本会话都允许 / 运行这一次 (Glimmer Blue) */}
      <View
        testID="approval-actions-row"
        style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2 }}
      >
        {orderedOptions.map((option) => {
          const isDecline = option.decision === "decline";
          const isPrimary = option.decision === "accept";
          const buttonDisabled = disabled || !props.canOperateThread;
          return (
            <Pressable
              key={option.decision}
              testID={`approval-btn-${option.decision}`}
              accessibilityRole="button"
              disabled={buttonDisabled}
              onPress={() => void props.onRespond(props.approval.requestId, option.decision)}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: isDecline ? 14 : 10,
                borderRadius: 13,
                flex: isDecline ? 0 : 1,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: isPrimary ? tokens.accent : tokens.sheet2,
                opacity: buttonDisabled ? 0.45 : pressed ? 0.82 : 1,
              })}
            >
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 14,
                  fontWeight: isPrimary ? "600" : "500",
                  color: isPrimary ? tokens.accentFg : isDecline ? tokens.delText : tokens.t1,
                }}
              >
                {buttonLabelOf(option)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {!props.canOperateThread ? (
        <Text style={{ fontSize: 12, color: tokens.t3 }}>
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
    </View>
  );
}

function ApprovalTextScroll(props: {
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  readonly fromEnd?: boolean;
}) {
  const box = useRef<ComponentRef<typeof ScrollView>>(null);
  return (
    <ScrollView
      ref={box}
      className="max-h-28"
      nestedScrollEnabled
      onContentSizeChange={
        props.fromEnd ? () => box.current?.scrollToEnd({ animated: false }) : undefined
      }
    >
      <ApprovalTextParts parts={props.parts} />
    </ScrollView>
  );
}

function ApprovalTextParts(props: { readonly parts: ReadonlyArray<ApprovalTextPart> }) {
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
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
