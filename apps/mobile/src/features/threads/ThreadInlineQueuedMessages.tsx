import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

export interface InlineQueuedMessageItem {
  readonly runId: RunId;
  readonly text: string;
  readonly attachmentCount: number;
}

export interface ThreadInlineQueuedBubbleListProps {
  readonly appearance: MobileThemeAppearance;
  readonly items: readonly InlineQueuedMessageItem[];
  readonly busyRunId?: RunId | null;
  readonly canSendNow: boolean;
  readonly onSendNow?: (runId: RunId) => void;
}

/**
 * Pure presentation for the inline queued message bubble matching 手机-01-会话进行中.html:
 * right-aligned muted bubble with "这轮做完后发送" footer and "现在发" action pill.
 */
export function ThreadInlineQueuedBubbleList(props: ThreadInlineQueuedBubbleListProps) {
  const gt = useGT();
  const tokens = getGlimmerDepthTokens(props.appearance);

  if (props.items.length === 0) return null;

  return (
    <View testID="thread-inline-queued-list" style={{ gap: 8, marginTop: 8, marginBottom: 4 }}>
      {props.items.map((item) => {
        const displayText =
          item.text.trim() || (item.attachmentCount > 0 ? gt("Attachments") : gt("Queued message"));
        const isBusy = props.busyRunId === item.runId;
        return (
          <View
            key={item.runId}
            testID={`thread-inline-queued-bubble-${item.runId}`}
            style={{
              alignSelf: "flex-end",
              maxWidth: "84%",
              borderRadius: 18,
              borderBottomRightRadius: 6,
              backgroundColor: tokens.isDark ? "#1C2432" : "#EAECEF",
              borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
              borderColor: tokens.line,
              paddingHorizontal: 13,
              paddingTop: 10,
              paddingBottom: 8,
              gap: 8,
            }}
          >
            <Text style={{ fontSize: 14.5, lineHeight: 20, color: tokens.t1 }}>{displayText}</Text>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 }}>
                <Svg width={12} height={12} viewBox="0 0 14 14" fill="none">
                  <Path
                    d="M7 2.2v4.8l3 1.8M12.2 7a5.2 5.2 0 1 1-10.4 0 5.2 5.2 0 0 1 10.4 0Z"
                    stroke={tokens.t3}
                    strokeWidth={1.35}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </Svg>
                <Text numberOfLines={1} style={{ fontSize: 12, color: tokens.t3 }}>
                  {gt("Send after this turn")}
                </Text>
              </View>

              {props.onSendNow ? (
                <Pressable
                  testID={`thread-inline-queued-send-now-${item.runId}`}
                  accessibilityRole="button"
                  accessibilityLabel={gt("Send now")}
                  disabled={!props.canSendNow || isBusy}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    props.onSendNow?.(item.runId);
                  }}
                  style={({ pressed }) => ({
                    minHeight: 24,
                    paddingHorizontal: 10,
                    paddingVertical: 3,
                    borderRadius: 9999,
                    backgroundColor: tokens.sheet,
                    borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
                    borderColor: tokens.line,
                    justifyContent: "center",
                    alignItems: "center",
                    opacity: !props.canSendNow || isBusy ? 0.5 : pressed ? 0.72 : 1,
                  })}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: tokens.t1 }}>
                    {gt("Send now")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function ThreadInlineQueuedMessages(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly appearance: MobileThemeAppearance;
}) {
  const m = useMessages();
  const workflow = useAtomValue(
    environmentThreadDetails.queueWorkflowAtom({
      environmentId: props.environmentId,
      threadId: props.threadId,
    }),
  );
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun, "promote queued message");
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue, "resume queue");
  const [busyRunId, setBusyRunId] = useState<RunId | null>(null);

  const queuedRuns = workflow?.queuedRuns ?? [];
  if (queuedRuns.length === 0) return null;

  const canSendNow = Boolean(
    workflow?.canSendNow || (workflow?.activeRun && workflow.canPromoteToSteer),
  );

  const handleSendNow = async (runId: RunId) => {
    if (busyRunId !== null || !workflow) return;
    setBusyRunId(runId);
    const result = workflow.canSendNow
      ? await resume({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, runId },
        })
      : workflow.activeRun && workflow.canPromoteToSteer
        ? await promote({
            environmentId: props.environmentId,
            input: {
              threadId: props.threadId,
              queuedRunId: runId,
              targetRunId: workflow.activeRun.id,
            },
          })
        : null;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        m(msg("Could not send queued message")),
        errorDisplayMessage(error, m) ?? m(msg("Try again.")),
      );
    }
  };

  return (
    <ThreadInlineQueuedBubbleList
      appearance={props.appearance}
      items={queuedRuns.map(({ run, text, attachments }) => ({
        runId: run.id,
        text,
        attachmentCount: attachments.length,
      }))}
      busyRunId={busyRunId}
      canSendNow={canSendNow}
      onSendNow={(runId) => {
        void handleSendNow(runId);
      }}
    />
  );
}
