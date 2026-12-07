import { useAtomValue } from "@effect/atom-react";
import {
  buildPendingUserInputAnswers,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useDerivedValue, useSharedValue } from "react-native-reanimated";
import { AppText } from "../../components/ui/AppText";
import { useThreadShells } from "../../state/entities";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";
import { PendingUserInputCard } from "../threads/PendingUserInputCard";
import { BotAction } from "./MobileBotSheetControls";
import type { DiscussionRoomMember } from "./room-store";

export function DiscussionApprovalDock(props: {
  environmentId: EnvironmentId;
  members: readonly DiscussionRoomMember[];
  canOperate: boolean;
  openThread: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const threads = useThreadShells();
  const [selected, setSelected] = useState<ThreadId | null>(null);
  const pending = props.members.flatMap((member) => {
    const thread = threads.find(
      (entry) => entry.environmentId === props.environmentId && entry.id === member.threadId,
    );
    return thread?.hasPendingApprovals || thread?.hasPendingUserInput ? [{ member, thread }] : [];
  });
  const active = pending.find(({ member }) => member.threadId === selected) ?? pending[0];
  if (!active) return null;

  return (
    <View className="mx-3 mb-2 gap-2 rounded-xl border border-border bg-card p-2">
      <AppText className="font-t3-semibold text-warning-foreground">
        {gt("Group approvals")}
      </AppText>
      {pending.length > 1 ? (
        <View className="flex-row flex-wrap gap-2">
          {pending.map(({ member }) => (
            <BotAction
              key={member.threadId}
              label={member.name}
              selected={member === active.member}
              onPress={() => setSelected(member.threadId)}
            />
          ))}
        </View>
      ) : null}
      <MemberRequest
        key={active.member.threadId}
        environmentId={props.environmentId}
        member={active.member}
        canOperate={props.canOperate}
        workspaceRoot={active.thread.worktreePath}
        openThread={props.openThread}
      />
    </View>
  );
}

function MemberRequest(props: {
  environmentId: EnvironmentId;
  member: DiscussionRoomMember;
  canOperate: boolean;
  workspaceRoot: string | null;
  openThread: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const { environmentId, member, canOperate } = props;
  const threadId = member.threadId;
  const requests = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  const approval = requests?.approvals[0];
  const question = requests?.userInputs[0];
  const respondApproval = useAtomCommand(threadEnvironment.respondToApproval);
  const respondQuestion = useAtomCommand(threadEnvironment.respondToUserInput);
  const dismissQuestion = useAtomCommand(threadEnvironment.dismissUserInput);
  const [responding, setResponding] = useState<RuntimeRequestId | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [draftState, setDraftState] = useState<{
    id: RuntimeRequestId;
    values: Record<string, PendingUserInputDraftAnswer>;
  } | null>(null);
  const questionId = question?.requestId;
  const drafts = draftState && draftState.id === questionId ? draftState.values : {};
  const answers = question ? buildPendingUserInputAnswers(question.questions, drafts) : null;
  const progress = useSharedValue(1);
  const coverage = useSharedValue(0);
  const maxHeight = useDerivedValue(() => 220);
  const submit = async (requestId: RuntimeRequestId, command: () => Promise<unknown>) => {
    if (!canOperate || responding) return;
    setResponding(requestId);
    return Promise.resolve()
      .then(command)
      .finally(() => setResponding(null));
  };

  return (
    <View className="gap-2">
      <BotAction label={member.name} onPress={() => setExpanded(!expanded)} selected={expanded} />
      {expanded && approval ? (
        <PendingApprovalCard
          approval={approval}
          canOperateThread={canOperate}
          respondingApprovalId={responding}
          onRespond={(requestId, decision) =>
            submit(requestId, () =>
              respondApproval({
                environmentId,
                input: { threadId, requestId, decision },
              }),
            )
          }
        />
      ) : null}
      {expanded && question && !approval ? (
        <PendingUserInputCard
          environmentId={environmentId}
          threadId={threadId}
          workspaceRoot={props.workspaceRoot}
          canOperateThread={canOperate}
          pendingUserInput={question}
          maxHeight={maxHeight}
          collapsed={false}
          onToggleCollapsed={() => setExpanded(false)}
          cardProgress={progress}
          cardCoverage={coverage}
          drafts={drafts}
          answers={answers}
          respondingUserInputId={responding}
          onSelectOption={(id, entry, value) =>
            setDraftState({
              id,
              values: {
                ...drafts,
                [entry.id]: togglePendingUserInputOptionSelection(entry, drafts[entry.id], value),
              },
            })
          }
          onChangeCustomAnswer={(id, key, customAnswer) =>
            setDraftState({
              id,
              values: { ...drafts, [key]: { ...drafts[key], customAnswer } },
            })
          }
          onSubmit={async () => {
            if (answers)
              return submit(question.requestId, () =>
                respondQuestion({
                  environmentId,
                  input: { threadId, requestId: question.requestId, answers },
                }),
              );
          }}
          onDismiss={() =>
            submit(question.requestId, () =>
              dismissQuestion({
                environmentId,
                input: { threadId, requestId: question.requestId },
              }),
            )
          }
        />
      ) : null}
      {expanded && !question && !approval ? (
        <BotAction
          label={gt("Open full conversation")}
          onPress={() => props.openThread(threadId)}
        />
      ) : null}
    </View>
  );
}
