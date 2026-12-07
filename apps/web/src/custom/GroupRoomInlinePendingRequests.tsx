import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { ShieldAlertIcon } from "lucide-react";
import { useState } from "react";
import { ApprovalText } from "../components/chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../components/chat/ComposerPendingApprovalActions";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { type GroupRoomMessagePendingRequests } from "./groupRoomRunManager";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";

function GroupRoomInlineApproval({
  threadRef,
  approval,
  t,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly approval: ThreadPendingApproval;
  readonly t: ReturnType<typeof useOrchestratorRoomsText>["t"];
}) {
  const canRespond = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRespond = async (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => {
    if (!canRespond || responding) return;
    setResponding(true);
    setError(null);
    const result = await respond({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, requestId, decision },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : t("Failed to submit response"));
    }
    setResponding(false);
    return result;
  };

  return (
    <div
      data-group-room-inline-approval={approval.requestId}
      className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/8 p-2.5 text-xs"
    >
      <div className="flex items-center gap-1.5 font-medium text-warning-foreground">
        <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
        <span>{t("Approval required inline")}</span>
      </div>
      <ApprovalText
        text={approval.detail || approval.requestKind}
        className="rounded-md bg-background/80 px-2 py-1.5 font-mono text-2xs"
      />
      {approval.reason ? <p className="text-2xs text-muted-foreground">{approval.reason}</p> : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <ComposerPendingApprovalActions
          requestId={approval.requestId}
          isResponding={responding}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={handleRespond}
        />
      </div>
      {error ? (
        <p role="alert" className="text-2xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function GroupRoomInlineUserInput({
  threadRef,
  userInput,
  t,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly userInput: ThreadPendingUserInput;
  readonly t: ReturnType<typeof useOrchestratorRoomsText>["t"];
}) {
  const canRespond = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToUserInput, { reportFailure: false });
  const [answers, setAnswers] = useState<Record<string, PendingUserInputDraftAnswer>>(() =>
    Object.fromEntries(
      userInput.questions.flatMap(({ id, initialAnswer }) =>
        initialAnswer === undefined ? [] : [[id, { customAnswer: initialAnswer }]],
      ),
    ),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolvedAnswers = buildPendingUserInputAnswers(
    userInput.questions.map((question) => ({ ...question, options: question.options ?? [] })),
    answers,
  );
  const canSubmit =
    canRespond &&
    userInput.responseCapability === "live" &&
    !submitting &&
    resolvedAnswers !== null;

  const handleSubmit = async () => {
    if (!canSubmit || resolvedAnswers === null) return;
    setSubmitting(true);
    setError(null);
    const result = await respond({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        requestId: userInput.requestId,
        answers: resolvedAnswers,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : t("Failed to submit response"));
    }
    setSubmitting(false);
  };

  return (
    <div
      data-group-room-inline-question={userInput.requestId}
      className="flex flex-col gap-2 rounded-lg border border-info/35 bg-info/8 p-2.5 text-xs"
    >
      <div className="flex items-center gap-1.5 font-medium text-info-foreground">
        <ShieldAlertIcon aria-hidden className="size-3.5 shrink-0" />
        <span>{t("Question required inline")}</span>
      </div>
      {userInput.questions.map((question) => {
        const options = question.options ?? [];
        const normalized = { ...question, options };
        const current = answers[question.id];
        return (
          <div key={question.id} className="flex flex-col gap-1.5">
            <p className="font-medium text-foreground">{question.question}</p>
            {options.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {options.map((option) => {
                  const value = option.value ?? option.label;
                  const selected = isPendingUserInputOptionSelected(normalized, current, value);
                  return (
                    <Button
                      key={value}
                      size="xs"
                      variant={selected ? "default" : "outline"}
                      disabled={
                        !canRespond || submitting || userInput.responseCapability !== "live"
                      }
                      aria-pressed={selected}
                      onClick={() =>
                        setAnswers((prev) => ({
                          ...prev,
                          [question.id]: togglePendingUserInputOptionSelection(
                            normalized,
                            prev[question.id],
                            value,
                          ),
                        }))
                      }
                    >
                      {option.label}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            {question.allowCustomAnswer !== false ? (
              <Input
                size="compact"
                value={current?.customAnswer ?? ""}
                disabled={!canRespond || submitting || userInput.responseCapability !== "live"}
                onChange={(event) =>
                  setAnswers((prev) => ({
                    ...prev,
                    [question.id]: setPendingUserInputCustomAnswer(
                      normalized,
                      prev[question.id],
                      event.currentTarget.value,
                    ),
                  }))
                }
                placeholder={t("Custom answer placeholder")}
                aria-label={question.question}
              />
            ) : null}
          </div>
        );
      })}
      <div className="flex items-center justify-end gap-2">
        <Button
          size="xs"
          variant="default"
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
        >
          {submitting ? t("Submitting answer") : t("Submit answer")}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-2xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function GroupRoomInlinePendingRequests({
  pending,
  t,
}: {
  readonly pending: GroupRoomMessagePendingRequests;
  readonly t: ReturnType<typeof useOrchestratorRoomsText>["t"];
}) {
  if (pending.approvals.length === 0 && pending.userInputs.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {pending.approvals.map((approval) => (
        <GroupRoomInlineApproval
          key={approval.requestId}
          threadRef={pending.threadRef}
          approval={approval}
          t={t}
        />
      ))}
      {pending.userInputs.map((userInput) => (
        <GroupRoomInlineUserInput
          key={userInput.requestId}
          threadRef={pending.threadRef}
          userInput={userInput}
          t={t}
        />
      ))}
    </div>
  );
}
