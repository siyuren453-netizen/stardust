import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  approvalTextParts,
  type ThreadUserInputQuestion,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { relativeTime } from "../../lib/time";
import { formatHomeProjectMachineLabel } from "./glimmerHomeHero";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import { useEnvironmentScope } from "../../state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

interface AttentionProps {
  readonly thread: EnvironmentThreadShell;
  readonly model: string;
  readonly project?: string;
  readonly machineLabel?: string;
  readonly nowMs: number;
  readonly onOpen: () => void;
}

export function HomeAttentionCard(props: AttentionProps) {
  const { thread } = props;
  const ref = { environmentId: thread.environmentId, threadId: thread.id };
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) {
    return <ThreadRequest {...props} target={ref} />;
  }
  if (thread.pendingSubagentRequest === "approval") {
    return <ChildRequest {...props} target={ref} />;
  }
  return <RequestCard {...props} target={ref} />;
}

function ThreadRequest(props: AttentionProps & { readonly target: ScopedThreadRef }) {
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(props.target));
  const approval = props.thread.hasPendingApprovals ? requests?.approvals[0] : undefined;
  const input = props.thread.hasPendingUserInput ? requests?.userInputs[0] : undefined;
  return (
    <RequestCard
      {...props}
      key={approval?.requestId ?? input?.requestId}
      approval={approval}
      input={input}
    />
  );
}

function ChildRequest(props: AttentionProps & { readonly target: ScopedThreadRef }) {
  const child = useAtomValue(childThreadApprovalsAtom(props.target))[0];
  return (
    <RequestCard
      {...props}
      key={JSON.stringify([child?.thread.threadId, child?.approval.requestId])}
      target={child?.thread ?? props.target}
      model={child?.title || props.model}
      approval={child?.approval}
    />
  );
}

function RequestCard(
  props: AttentionProps & {
    readonly target: ScopedThreadRef;
    readonly approval?: ThreadPendingApproval | undefined;
    readonly input?: ThreadPendingUserInput | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const tokens = useGlimmerDepthTokens();
  const fallback = getGlimmerDepthTokens(tokens.isDark ? "dark" : "light");
  const cardBg = tokens.silkCardBg ?? fallback.silkCardBg;
  const cardBorder = tokens.silkCardBorder ?? fallback.silkCardBorder;
  const accentStrip = tokens.warn ?? fallback.warn;
  const codeBg = tokens.codeCardBg ?? fallback.codeCardBg;
  const codeText = tokens.codeCardText ?? fallback.codeCardText;
  const codeBorder = tokens.codeCardBorder ?? fallback.codeCardBorder;
  const { thread, target, approval, input, model, onOpen } = props;
  const canOperate = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [state, setState] = useState<"idle" | "submitting" | "failed" | "sent">("idle");
  const submittingRef = useRef(false);
  const busy = state === "submitting" || state === "sent";
  const asking =
    !approval && (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input");
  const directQuestion = input?.questions.length === 1 ? input.questions[0] : undefined;
  const canAnswerDirectly =
    asking &&
    canOperate &&
    input?.responseCapability === "live" &&
    directQuestion !== undefined &&
    directQuestion.multiSelect === false &&
    directQuestion.allowCustomAnswer === false &&
    directQuestion.options.length > 0 &&
    directQuestion.options.length <= 4 &&
    directQuestion.options.every((option) => option.preview === undefined);
  const command = approval?.requestKind === "command" && !approval.pushHooks;
  const detail =
    approval?.detail &&
    approvalTextParts(approval.detail, {
      length: 400,
      tailLength: 64,
      namedRuns: 8,
      tailNamedRuns: 2,
    });
  // One tap can only grant the exact one-time action shown here. Keep warnings and
  // multi-part requests with their full explanation in the conversation.
  const canApprove =
    canOperate &&
    approval?.responseCapability === "live" &&
    !approval.pushHooks &&
    !approval.fullAccessOverride &&
    (!approval.options || approval.options.some((option) => option.decision === "accept")) &&
    !approval.options?.some((option) => option.warning) &&
    detail &&
    !detail.hiddenLength &&
    !detail.parts.some((part) => part.named);
  const approve = async () => {
    if (!canApprove || busy || submittingRef.current) return;
    submittingRef.current = true;
    setState("submitting");
    const result = await respond({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, requestId: approval.requestId, decision: "accept" },
    });
    submittingRef.current = false;
    setState(result._tag === "Failure" ? "failed" : "sent");
  };
  const answerOption = async (question: ThreadUserInputQuestion, value: string) => {
    if (!canAnswerDirectly || busy || submittingRef.current) return;
    submittingRef.current = true;
    setState("submitting");
    const result = await respondToUserInput({
      environmentId: target.environmentId,
      input: {
        threadId: target.threadId,
        requestId: input!.requestId,
        answers: { [question.id]: value },
      },
    });
    submittingRef.current = false;
    setState(result._tag === "Failure" ? "failed" : "sent");
  };
  const summary = approval
    ? command && detail
      ? gt("{model} wants to run", { model })
      : (approval.appName ?? gt("{model} needs your approval", { model }))
    : asking
      ? input?.questions[0]?.question
      : thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval"
        ? gt("Waiting for approval")
        : thread.hasActionableProposedPlan
          ? gt("Review plan")
          : gt("Review guest messages");
  const openQuestion = asking && !summary && !canAnswerDirectly;
  const header = (
    <View className="gap-1">
      <View className="flex-row items-start gap-2">
        <AppText className="flex-1 text-base font-t3-medium">
          {displayThreadTitle(thread.title, m)}
        </AppText>
        <AppText
          className="max-w-[40%] text-sm text-foreground-secondary"
          style={GLIMMER_TABULAR_NUM_STYLE}
        >
          {relativeTime(
            approval?.createdAt ?? input?.createdAt ?? thread.updatedAt,
            toServerClock(target.environmentId, props.nowMs),
            m,
          )}
        </AppText>
      </View>
      <View className="flex-row items-center justify-between gap-2">
        {props.project ? (
          <AppText className="min-w-0 shrink text-sm text-foreground-secondary" numberOfLines={1}>
            {formatHomeProjectMachineLabel(props.project, props.machineLabel)}
          </AppText>
        ) : null}
        {openQuestion ? (
          <AppText className="text-sm font-t3-medium text-primary-text">
            {gt("Answer", { $context: "answer a question" })}
          </AppText>
        ) : null}
      </View>
    </View>
  );
  if (openQuestion) {
    return (
      <GlimmerPressable
        haptic="selection"
        accessibilityRole="button"
        onPress={onOpen}
        className="overflow-hidden rounded-[20px]"
        style={{
          backgroundColor: cardBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: cardBorder,
          borderCurve: "continuous",
        }}
      >
        <View className="flex-row">
          <View style={{ width: 3.5, backgroundColor: accentStrip }} />
          <View className="min-w-0 flex-1 gap-1 p-4">{header}</View>
        </View>
      </GlimmerPressable>
    );
  }
  return (
    <View
      className="overflow-hidden rounded-[20px]"
      style={{
        backgroundColor: cardBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: cardBorder,
        borderCurve: "continuous",
      }}
    >
      <View className="flex-row">
        <View style={{ width: 3.5, backgroundColor: accentStrip }} />
        <View className="min-w-0 flex-1 gap-3 p-4">
          {header}
          {summary ? (
            <View className="gap-2">
              <AppText className="max-w-full text-sm font-t3-medium text-foreground">
                {summary}
              </AppText>
              {detail ? (
                <View
                  className="max-w-full rounded-xl px-3 py-2"
                  style={{
                    backgroundColor: command ? codeBg : undefined,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: command ? codeBorder : cardBorder,
                  }}
                >
                  <AppText
                    className={command ? "font-mono text-xs" : "text-sm"}
                    style={command ? { color: codeText, lineHeight: 18 } : undefined}
                  >
                    {detail.parts.map((part) => part.text).join("")}
                    {detail.hiddenLength
                      ? "…" + detail.tail.map((part) => part.text).join("")
                      : null}
                  </AppText>
                </View>
              ) : null}
            </View>
          ) : null}
          {approval?.reason ? (
            <AppText className="text-sm text-foreground-secondary">{approval.reason}</AppText>
          ) : null}
          {canAnswerDirectly ? (
            <View className="gap-2">
              {directQuestion.options.map((option) => {
                const value = option.value ?? option.label.trim();
                return (
                  <GlimmerPressable
                    key={value}
                    haptic="selection"
                    accessibilityRole="button"
                    disabled={busy}
                    accessibilityState={{ busy, disabled: busy }}
                    onPress={() => void answerOption(directQuestion, value)}
                    className="min-h-[48px] rounded-2xl border border-border bg-subtle px-3 py-2 disabled:opacity-50"
                  >
                    <AppText className="text-base font-t3-medium">{option.label}</AppText>
                    {option.description && option.description !== option.label ? (
                      <AppText className="text-sm text-foreground-secondary">
                        {option.description}
                      </AppText>
                    ) : null}
                  </GlimmerPressable>
                );
              })}
            </View>
          ) : null}
          <View className="flex-row gap-2.5">
            {canApprove || asking ? (
              <GlimmerPressable
                haptic="light"
                accessibilityRole="button"
                disabled={busy}
                accessibilityState={{ busy }}
                onPress={asking ? onOpen : approve}
                containerStyle={{ flex: 1 }}
                className="min-h-[46px] flex-1 items-center justify-center rounded-2xl bg-primary px-3 py-2 disabled:opacity-50"
              >
                <AppText
                  className="text-center text-sm font-t3-semibold"
                  style={{ color: tokens.accentFg ?? fallback.accentFg }}
                >
                  {asking
                    ? gt("Answer", { $context: "answer a question" })
                    : gt("Approve", { $context: "allow this action once" })}
                </AppText>
              </GlimmerPressable>
            ) : null}
            <GlimmerPressable
              haptic="selection"
              accessibilityRole="button"
              onPress={onOpen}
              containerStyle={{ flex: 1 }}
              className="min-h-[46px] flex-1 items-center justify-center rounded-2xl bg-subtle px-3 py-2"
            >
              <AppText className="text-center text-sm font-t3-medium">
                {gt("View", { $context: "open conversation to review a request" })}
              </AppText>
            </GlimmerPressable>
          </View>
          {state === "failed" ? (
            <AppText
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="text-sm text-danger-foreground"
            >
              {approval
                ? gt("Failed to submit approval decision.")
                : gt("Could not send your answer. Try again.")}
            </AppText>
          ) : null}
        </View>
      </View>
    </View>
  );
}
