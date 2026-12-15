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
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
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

export function ThreadInlineQueuedBubbleList(props: ThreadInlineQueuedBubbleListProps) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);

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
            className="max-w-[84%] self-end rounded-[20px] rounded-br-lg px-3.5 pb-1 pt-2.5"
            style={{ backgroundColor: tokens.sheet2, borderCurve: "continuous" }}
          >
            <Text className="text-base">{displayText}</Text>
            <View className="min-h-[44px] flex-row flex-wrap items-center justify-between gap-x-3">
              <View className="min-w-0 shrink flex-row items-center gap-1.5">
                <SymbolView name="clock" size={13} tintColor={tokens.t3} />
                <Text className="shrink text-2xs text-foreground-muted">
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
                  accessibilityState={{ busy: isBusy, disabled: !props.canSendNow || isBusy }}
                  className="min-h-[44px] min-w-[44px] shrink items-center justify-center active:opacity-60 disabled:opacity-50"
                >
                  <Text className="font-t3-semibold text-xs" style={{ color: tokens.accentText }}>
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
