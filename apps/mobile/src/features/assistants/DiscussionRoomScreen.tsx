import { serializeDiscussionRoomToRemoteRecord } from "@t3tools/shared/custom/group-rooms";
import { DiscussionRuntimePanel } from "./DiscussionRuntimePanel";
import { DiscussionMembersSheet } from "./DiscussionMembersSheet";
import { pickBotMascotForSeed, mascotAvatar } from "@t3tools/shared/custom/orca-bot-mascots";
import { useMobileBotClient, useMobileBotDirectory } from "../../custom/use-mobile-bots";
import { startOpeningEnvironmentThread } from "../../state/threads";
import { GroupBotWorkItemsSheet } from "./GroupBotWorkItemsSheet";
import { DiscussionApprovalDock } from "./DiscussionApprovalDock";
import { BotAction } from "./MobileBotSheetControls";
import { mentionedDiscussionMembers, discussionRelayTargets } from "./discussion-mentions";
import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  resolveCustomServerConnectionFromPrepared,
  type CustomServerConnection,
} from "../../custom/customHttp";
import { CreateDiscussionRoom } from "./CreateDiscussionRoom";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { createNewTaskDraft, mergeComposerDraftContent } from "../../state/use-composer-drafts";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { roomRepliesByEnvironment } from "./DiscussionRoomReplies";
import { assistantAllowsDelegation, assistantAvatarPreset } from "../../custom/assistantProfiles";
import {
  editDiscussionRooms,
  watchDiscussionRooms,
  postDiscussionAction,
  useDiscussionRooms,
  type DiscussionRoom,
  type DiscussionRoomMember,
  type DiscussionRoomReply,
} from "./room-store";

const discussionRoomWatchAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((connection: CustomServerConnection | null) =>
    Atom.make((get) => {
      if (connection) get.addFinalizer(watchDiscussionRooms(environmentId, connection));
    }),
  ),
);

type Params = { environmentId: string; roomId?: string };
export function DiscussionRoomScreen({ route }: StaticScreenProps<Params>) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const syncConnection = useMemo(
    () => resolveCustomServerConnectionFromPrepared(prepared),
    [prepared],
  );
  useAtomValue(discussionRoomWatchAtom(environmentId)(syncConnection));
  const rooms = useDiscussionRooms(environmentId);
  const id = route.params.roomId;
  if (id) {
    const room = rooms.find((entry) => entry.id === id);
    return room ? (
      <Discussion key={room.id} room={room} environmentId={environmentId} />
    ) : (
      <SettingsScreen title={gt("Group chat")}>
        <Text className="p-4 text-foreground-muted">{gt("Unavailable")}</Text>
      </SettingsScreen>
    );
  }
  return <CreateDiscussionRoom environmentId={environmentId} syncConnection={syncConnection} />;
}

function Discussion({
  room,
  environmentId,
}: {
  room: DiscussionRoom;
  environmentId: EnvironmentId;
}) {
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const markdownStyles = useMarkdownPreviewStyles();
  const navigation = useNavigation();
  const preparedOption = usePreparedConnection(environmentId);
  const syncConnection = resolveCustomServerConnectionFromPrepared(
    Option.getOrNull(preparedOption),
  );
  const threads = useThreadShells();
  const create = useAtomCommand(threadEnvironment.create);
  const start = useAtomCommand(threadEnvironment.startTurn);
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const [prompt, setPrompt] = useState("");
  const [openSheet, setOpenSheet] = useState<"members" | "items" | null>(null);
  const [ownedRoundId, setOwnedRoundId] = useState<string | null>(null);
  const currentRound = useRef<AbortController | null>(null);
  const dispatching = useRef(false);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const botClient = useMobileBotClient(environmentId);
  const bots = useMobileBotDirectory(botClient, true);
  const editRoom = (edit: (value: DiscussionRoom) => DiscussionRoom) =>
    editDiscussionRooms(
      environmentId,
      (rooms) => rooms.map((entry) => (entry.id === room.id ? edit(entry) : entry)),
      { connection: syncConnection },
    );
  const openThread = (id: ThreadId, host = environmentId) => {
    setOpenSheet(null);
    Keyboard.dismiss();
    startOpeningEnvironmentThread(host, id);
    navigation.dispatch(StackActions.push("Thread", { environmentId: host, threadId: id }));
  };
  const openMember = (member: DiscussionRoomMember) =>
    openThread(
      (member.environmentId && member.environmentId !== environmentId) ||
        known.some((entry) => entry.threadId === member.threadId)
        ? member.threadId
        : member.assistantId,
      member.environmentId ?? environmentId,
    );
  const openReply = (reply: DiscussionRoomReply) => {
    const member = room.members.find((m) => m.assistantId === reply.memberId);
    openThread(
      reply.threadId ??
        known.find((m) => m.assistantId === reply.memberId)?.threadId ??
        reply.memberId,
      reply.environmentId ?? member?.environmentId ?? environmentId,
    );
  };
  const memberName = (reply: DiscussionRoomReply) =>
    reply.memberName ??
    room.members.find((member) => member.assistantId === reply.memberId)?.name ??
    "";
  const startTopic = () => {
    if (!canOperate || active || busy || ownedRoundId) return;
    currentRound.current?.abort();
    setOwnedRoundId(null);
    setPrompt("");
    setFailure(null);
    editRoom((value) => ({
      ...value,
      topicId: uuidv4(),
      rounds: value.rounds.map((round) => ({
        ...round,
        replies: round.replies.map((reply) => {
          const member = value.members.find((entry) => entry.assistantId === reply.memberId);
          return {
            ...reply,
            ...(reply.threadId || !member ? {} : { threadId: member.threadId }),
            ...(reply.memberName || !member ? {} : { memberName: member.name }),
          };
        }),
      })),
      members: value.members.map((member) => ({
        ...member,
        threadId:
          member.environmentId && member.environmentId !== environmentId
            ? member.assistantId
            : ThreadId.make(uuidv4()),
      })),
    }));
  };
  const known = room.members.filter((m) =>
    threads.some((t) => t.environmentId === environmentId && t.id === m.threadId),
  );
  const usedThreads = new Set(known.map((member) => member.threadId));
  for (const round of room.rounds) {
    if (round.summaryThreadId && !round.summaryText) usedThreads.add(round.summaryThreadId);
    for (const reply of round.replies) {
      if (reply.threadId && !reply.text && !reply.error) usedThreads.add(reply.threadId);
    }
  }
  const threadIds = JSON.stringify([...usedThreads].sort());
  const { answers, completed } = useAtomValue(roomRepliesByEnvironment(environmentId)(threadIds));
  const latest = room.rounds.at(-1);
  const last = latest?.topicId === room.topicId ? latest : undefined;
  const transcript = (last?.replies ?? [])
    .flatMap((reply) => {
      const text = answers.get(reply.messageId) ?? reply.text;
      return text ? [`${memberName(reply)} · ${text}`] : [];
    })
    .join("\n\n");
  const runningMembers = known.flatMap((member) => {
    const thread = threads.find(
      (t) => t.environmentId === environmentId && t.id === member.threadId,
    );
    const runId = thread?.runtime?.activeRunId;
    return runId ? [{ threadId: member.threadId, runId }] : [];
  });
  const serverRunning = room.runtime?.status === "running";
  const active = serverRunning || runningMembers.length > 0;
  const canStop = canOperate && (active || busy || ownedRoundId !== null);
  const stopRunningMembers = () => {
    if (!canStop || stopping) return;
    currentRound.current?.abort();
    setOwnedRoundId(null);
    setStopping(true);
    if (serverRunning && syncConnection) {
      void postDiscussionAction(syncConnection, room.id, "stop", {})
        .then((supported) => {
          if (!supported)
            return Promise.all(
              runningMembers.map((entry) => interruptTurn({ environmentId, input: entry })),
            );
          return undefined;
        })
        .catch((error) => setFailure(String(error)))
        .finally(() => setStopping(false));
      return;
    }
    void Promise.allSettled(
      runningMembers.map((entry) =>
        interruptTurn({
          environmentId,
          input: { threadId: entry.threadId, runId: entry.runId },
        }),
      ),
    ).finally(() => setStopping(false));
  };
  const confirmDeleteRoom = () => {
    Keyboard.dismiss();
    Dialog.confirm({
      title: gt("Delete group chat?"),
      message: gt("This removes the discussion room from this device."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: async () => {
        if (serverRunning && syncConnection) {
          try {
            await postDiscussionAction(syncConnection, room.id, "stop", {});
          } catch (error) {
            setFailure(String(error));
            return;
          }
        }
        currentRound.current?.abort();
        if (canOperate && !serverRunning && runningMembers.length > 0) {
          void Promise.allSettled(
            runningMembers.map((entry) =>
              interruptTurn({
                environmentId,
                input: { threadId: entry.threadId, runId: entry.runId },
              }),
            ),
          );
        }
        editDiscussionRooms(
          environmentId,
          (rooms) => rooms.filter((entry) => entry.id !== room.id),
          { connection: syncConnection },
        );
        navigation.goBack();
      },
    });
  };
  const conclusion =
    (last?.summaryMessageId ? answers.get(last.summaryMessageId) : undefined) ?? last?.summaryText;
  const summariesReady = last?.replies.every(
    (reply) => reply.error || answers.has(reply.messageId) || Boolean(reply.text),
  );
  const summarySource = threads.find(
    (t) =>
      t.environmentId === environmentId &&
      !t.deletedAt &&
      !t.archivedAt &&
      assistantAllowsDelegation(t.assistantProfile) &&
      last?.replies.some(
        (reply) => reply.memberId === t.id && (reply.text || answers.has(reply.messageId)),
      ),
  );
  const summarize = async () => {
    if (!last || !transcript || busy || active || !canOperate || !summariesReady || !summarySource)
      return;
    const source = summarySource;
    const member = room.members.find((m) => m.assistantId === source.id);
    if (!member) return;
    const messageId = MessageId.make(uuidv4());
    setBusy(true);
    const result = await start({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId: member.threadId,
        modelSelection: source.modelSelection,
        runtimeMode: source.runtimeMode,
        interactionMode: source.interactionMode,
        message: {
          messageId,
          role: "user",
          text: [
            gt("Summarize the discussion, including agreements, differences and next actions."),
            last.prompt,
            transcript,
          ].join("\n\n"),
          attachments: [],
        },
        dispatchMode: "start",
      },
    });
    setBusy(false);
    if (result._tag === "Success") {
      editDiscussionRooms(
        environmentId,
        (rooms) =>
          rooms.map((r) =>
            r.id === room.id
              ? {
                  ...r,
                  rounds: r.rounds.map((round) =>
                    round.id === last.id
                      ? { ...round, summaryMessageId: messageId, summaryThreadId: member.threadId }
                      : round,
                  ),
                }
              : r,
          ),
        { connection: syncConnection },
      );
    } else setFailure(gt("Could not send the message"));
  };
  const dispatchReplies = async (
    targets: readonly DiscussionRoomMember[],
    roundId: string,
    question: string,
    signal: AbortSignal,
  ) => {
    if (targets.length === 0 || signal.aborted) return;
    dispatching.current = true;
    setBusy(true);
    const bindings = new Map(
      targets
        .filter((member) => member.threadId === member.assistantId)
        .map((member) => [member.assistantId, ThreadId.make(uuidv4())]),
    );
    const jobs = targets.map((entry) => {
      const member = { ...entry, threadId: bindings.get(entry.assistantId) ?? entry.threadId };
      return {
        member,
        reply: {
          memberId: member.assistantId,
          memberName: member.name,
          threadId: member.threadId,
          messageId: MessageId.make(uuidv4()),
        },
      };
    });
    editRoom((value) => ({
      ...value,
      members:
        bindings.size === 0
          ? value.members
          : value.members.map((member) => ({
              ...member,
              threadId: bindings.get(member.assistantId) ?? member.threadId,
            })),
      rounds: value.rounds.map((round) =>
        round.id === roundId
          ? { ...round, replies: [...round.replies, ...jobs.map(({ reply }) => reply)] }
          : round,
      ),
    }));
    const roster = room.members
      .filter((member) => !member.muted)
      .map((member) => `@${member.name}`)
      .join(", ");
    await Promise.all(
      jobs.map(({ member, reply }) => {
        const fail = (error: string) =>
          editRoom((value) => ({
            ...value,
            rounds: value.rounds.map((round) =>
              round.id !== roundId
                ? round
                : {
                    ...round,
                    replies: round.replies.map((entry) =>
                      entry.messageId === reply.messageId ? { ...entry, error } : entry,
                    ),
                  },
            ),
          }));
        const dispatch = async () => {
          const source = threads.find(
            (entry) => entry.id === member.assistantId && entry.environmentId === environmentId,
          );
          if (
            !source ||
            source.deletedAt ||
            source.archivedAt ||
            !assistantAllowsDelegation(source.assistantProfile)
          ) {
            fail(gt("Assistant unavailable"));
            return;
          }
          if (!known.some((entry) => entry.threadId === member.threadId)) {
            const made = await create({
              environmentId,
              input: {
                creationSource: "mobile",
                threadId: member.threadId,
                projectId: source.projectId,
                title: room.title,
                assistantConversationOf: source.id,
                modelSelection: source.modelSelection,
                runtimeMode: source.runtimeMode,
                interactionMode: source.interactionMode,
                branch: null,
                worktreePath: null,
              },
            });
            if (made._tag === "Failure") {
              fail(gt("Could not create the conversation"));
              return;
            }
          }
          if (signal.aborted) {
            fail(gt("Stopped"));
            return;
          }
          const result = await start({
            environmentId,
            input: {
              creationSource: "mobile",
              threadId: member.threadId,
              modelSelection: source.modelSelection,
              runtimeMode: source.runtimeMode,
              interactionMode: source.interactionMode,
              message: {
                messageId: reply.messageId,
                role: "user",
                text: [
                  gt(
                    "You are answering in a group chat. Use an @mention only when asking another member to respond. Members: {members}",
                    { members: roster },
                  ),
                  question,
                ].join("\n\n"),
                attachments: [],
              },
              dispatchMode: "start",
            },
          });
          if (result._tag === "Failure") fail(gt("Could not send the message"));
          if (signal.aborted && result._tag === "Success") {
            await interruptTurn({ environmentId, input: { threadId: member.threadId } });
          }
        };
        return dispatch().catch((cause: unknown) => {
          fail(cause instanceof Error ? cause.message : String(cause));
        });
      }),
    ).finally(() => {
      dispatching.current = false;
      setBusy(false);
    });
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || !canOperate || busy || active || dispatching.current || ownedRoundId) return;
    const mentioned = mentionedDiscussionMembers(question, room.members);
    const target = (mentioned.length > 0 ? mentioned : room.members).filter(
      (member) => !member.muted,
    );
    if (target.length === 0) {
      setFailure(gt("No available members"));
      return;
    }
    const round = {
      id: uuidv4(),
      prompt: question,
      createdAt: new Date().toISOString(),
      replies: [],
      ...(room.topicId ? { topicId: room.topicId } : {}),
    };
    if (syncConnection) {
      dispatching.current = true;
      setBusy(true);
      const accepted = await postDiscussionAction(
        syncConnection,
        room.id,
        "dispatch",
        {
          message: question,
          messageId: round.id,
          roomUpdatedAt: room.updatedAt,
          maxRounds: 1,
          autoSummary: false,
        },
        () => serializeDiscussionRoomToRemoteRecord(room, environmentId),
      ).catch((error) => {
        setFailure(String(error));
        return null;
      });
      dispatching.current = false;
      setBusy(false);
      if (accepted === null) return;
      if (accepted) {
        setPrompt("");
        setFailure(null);
        return;
      }
    }
    const controller = new AbortController();
    currentRound.current = controller;
    setOwnedRoundId(round.id);
    setFailure(null);
    setPrompt("");
    editRoom((value) => ({ ...value, rounds: [...value.rounds, round] }));
    void dispatchReplies(
      target,
      round.id,
      [conclusion ?? transcript, question].filter(Boolean).join("\n\n"),
      controller.signal,
    );
  };

  const relay = useEffectEvent(() => {
    const controller = currentRound.current;
    if (!canOperate || !last || !controller || controller.signal.aborted || dispatching.current)
      return;
    const targets = discussionRelayTargets(
      last.replies.map((reply) => answers.get(reply.messageId) ?? reply.text ?? "").join("\n"),
      room.members,
      last.replies,
    );
    if (targets.length > 0) {
      void dispatchReplies(
        targets,
        last.id,
        [last.prompt, transcript].filter(Boolean).join("\n\n"),
        controller.signal,
      );
    } else {
      setOwnedRoundId(null);
    }
  });
  const resultReady = room.rounds.some(
    (round) =>
      round.replies.some(
        (reply) => !reply.text && !reply.error && completed.has(reply.messageId),
      ) ||
      (round.summaryMessageId &&
        !round.summaryText &&
        answers.has(round.summaryMessageId) &&
        completed.has(round.summaryMessageId)),
  );
  const persistResults = useEffectEvent((finishedMessages: ReadonlySet<string>) => {
    editRoom((value) => ({
      ...value,
      rounds: value.rounds.map((round) => ({
        ...round,
        replies: round.replies.map((reply) => {
          if (reply.text || reply.error || !finishedMessages.has(reply.messageId)) return reply;
          const text = answers.get(reply.messageId);
          return text ? { ...reply, text } : { ...reply, error: gt("No reply") };
        }),
        ...(round.summaryMessageId &&
        finishedMessages.has(round.summaryMessageId) &&
        answers.has(round.summaryMessageId) &&
        !round.summaryText
          ? { summaryText: answers.get(round.summaryMessageId)! }
          : {}),
      })),
    }));
  });
  const relayReady = Boolean(
    last?.id === ownedRoundId &&
    last &&
    last.replies.length > 0 &&
    last.replies.every((reply) => reply.error || reply.text || completed.has(reply.messageId)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- archives completed host replies and starts the next group dispatch
  useEffect(() => {
    if (!canOperate) return;
    if (resultReady) persistResults(completed);
    if (!relayReady || active || busy) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) relay();
    });
    return () => {
      cancelled = true;
    };
  }, [canOperate, resultReady, relayReady, active, busy, completed]);

  const project = threads.find(
    (t) => t.environmentId === environmentId && room.members.some((m) => m.assistantId === t.id),
  )?.projectId;
  const avatar = (assistantId: ThreadId, size: number) => {
    const thread = threads.find((t) => t.id === assistantId && t.environmentId === environmentId);
    const bot = bots.find((entry) => entry.threadId === assistantId);
    return (
      <AssistantAvatarSvg
        seed={assistantId}
        avatar={bot ? undefined : mascotAvatar(pickBotMascotForSeed(assistantId))}
        bot={bot}
        botClient={botClient}
        preset={assistantAvatarPreset(thread?.assistantProfile)}
        size={size}
        hideStatusDot
      />
    );
  };
  return (
    <SettingsScreen
      title={room.title}
      subtitle={gt("{members} members · {rounds} rounds", {
        members: room.members.length,
        rounds: room.rounds.length,
      })}
      actions={[
        {
          accessibilityLabel: gt("Group work items"),
          icon: "list.number",
          onPress: () => {
            Keyboard.dismiss();
            setOpenSheet("items");
          },
        },
        ...(canStop
          ? [
              {
                accessibilityLabel: gt("Stop running members"),
                icon: "stop.fill" as const,
                destructive: true,
                loading: stopping,
                disabled: stopping,
                onPress: stopRunningMembers,
              },
            ]
          : []),
      ]}
      menus={[
        {
          title: gt("Discussion actions"),
          icon: "ellipsis.circle",
          items: [
            ...(canStop
              ? [
                  {
                    id: "stop-running",
                    title: gt("Stop running members"),
                    icon: "stop.fill" as const,
                    disabled: stopping,
                    onPress: stopRunningMembers,
                  },
                ]
              : []),
            {
              id: "members",
              title: gt("Manage members"),
              icon: "person.2",
              onPress: () => {
                Keyboard.dismiss();
                setOpenSheet("members");
              },
            },
            {
              id: "delete-room",
              title: gt("Delete group chat"),
              icon: "trash" as const,
              destructive: true,
              onPress: confirmDeleteRoom,
            },
          ],
        },
      ]}
    >
      <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
        <ScreenScrollView
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          className="flex-1"
          contentContainerClassName="gap-4 px-4 py-3"
        >
          <View className="flex-row flex-wrap items-center gap-2">
            <View className="flex-row pl-2">
              {room.members.slice(0, 5).map((member) => (
                <Pressable
                  key={member.assistantId}
                  accessibilityRole="button"
                  accessibilityLabel={member.name}
                  onPress={() => openMember(member)}
                  className="-ml-2 rounded-full border-2 border-card"
                >
                  {avatar(member.assistantId, 30)}
                </Pressable>
              ))}
            </View>
            <BotAction label={gt("Members")} onPress={() => setOpenSheet("members")} />
            <BotAction
              label={gt("New topic")}
              disabled={!canOperate || active || busy || ownedRoundId !== null}
              onPress={startTopic}
            />
          </View>
          <View className="flex-row flex-wrap gap-1.5">
            {room.members.map((m) => (
              <Pressable
                key={m.assistantId}
                accessibilityRole="button"
                onPress={() => openMember(m)}
                className="min-h-11 flex-row items-center gap-1 rounded-full border border-border bg-subtle-strong px-2 py-1"
              >
                {avatar(m.assistantId, 16)}
                <Text className="text-sm text-foreground">{m.name}</Text>
              </Pressable>
            ))}
          </View>
          <DiscussionRuntimePanel
            room={room}
            connection={canOperate ? syncConnection : null}
            onError={setFailure}
          />
          {room.rounds.map((round, index) => (
            <View key={round.id} className="gap-3">
              {index > 0 && room.rounds[index - 1]?.topicId !== round.topicId ? (
                <Text className="text-center text-sm text-foreground-muted">{gt("New topic")}</Text>
              ) : null}
              <Text
                selectable
                className="max-w-[82%] self-end rounded-2xl bg-subtle-strong px-3 py-2 text-foreground"
              >
                {round.prompt}
              </Text>
              {round.replies.map((reply) => {
                const replyMarkdown = answers.get(reply.messageId) ?? reply.text;
                return (
                  <View key={reply.messageId} className="flex-row items-start gap-2.5">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={memberName(reply)}
                      onPress={() => openReply(reply)}
                    >
                      {avatar(reply.memberId, 28)}
                    </Pressable>
                    <View className="min-w-0 flex-1 gap-1">
                      <Pressable accessibilityRole="button" onPress={() => openReply(reply)}>
                        <Text className="font-t3-semibold text-sm text-foreground-secondary">
                          {memberName(reply)}
                        </Text>
                      </Pressable>
                      {reply.error ? (
                        <Text
                          selectable
                          className="rounded-xl border border-border p-3 text-danger-foreground"
                        >
                          {reply.error}
                        </Text>
                      ) : replyMarkdown ? (
                        <View className="rounded-xl border border-border p-3">
                          <SelectableMarkdownText
                            markdown={replyMarkdown}
                            textStyle={markdownStyles.nativeTextStyle}
                            preserveSoftBreaks
                          />
                        </View>
                      ) : (
                        <Text className="rounded-xl border border-border p-3 text-foreground-muted">
                          {gt("Waiting for reply")}
                        </Text>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
          {transcript && !conclusion ? (
            <Pressable
              accessibilityRole="button"
              disabled={!canOperate || active || busy || !summariesReady || !summarySource}
              onPress={() => void summarize()}
              className="self-start rounded-full bg-inline-skill-background px-3 py-2 disabled:opacity-50"
            >
              <Text className="text-sm text-primary-text">
                {last?.summaryMessageId && active
                  ? gt("Waiting for reply")
                  : gt("Summarize discussion")}
              </Text>
            </Pressable>
          ) : null}
          {conclusion ? (
            <SettingsSection title={gt("Discussion summary")}>
              <View className="px-3.5 py-3">
                <SelectableMarkdownText
                  markdown={conclusion}
                  textStyle={markdownStyles.nativeTextStyle}
                  preserveSoftBreaks
                />
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={!project || !canOperate}
                className="border-t border-border p-3"
                onPress={async () => {
                  if (!project) return;
                  const draftId = createNewTaskDraft({ environmentId, projectId: project });
                  await mergeComposerDraftContent(draftId, { text: conclusion, attachments: [] });
                  navigation.dispatch(
                    StackActions.push("Thread", {
                      draft: { environmentId, projectId: project, draftId },
                    }),
                  );
                }}
              >
                <Text className="text-primary-text">{gt("Create task from discussion")}</Text>
              </Pressable>
            </SettingsSection>
          ) : null}
        </ScreenScrollView>
        {failure ? (
          <Text accessibilityRole="alert" className="px-4 text-sm text-danger-foreground">
            {failure}
          </Text>
        ) : null}
        <DiscussionApprovalDock
          environmentId={environmentId}
          members={known}
          canOperate={canOperate}
          openThread={openThread}
        />
        <View
          style={{ marginBottom: keyboardVisible ? 8 : Math.max(8, insets.bottom) }}
          className="mx-3 gap-2 rounded-2xl border border-border bg-card px-3 py-2"
        >
          <AppTextInput
            accessibilityLabel={gt("Follow-up question")}
            placeholder={gt("Ask the group or @mention a member")}
            value={prompt}
            onChangeText={setPrompt}
            multiline
            className="max-h-28 rounded-xl bg-subtle px-3 py-2 text-foreground"
          />
          <View className="flex-row items-center justify-between">
            {canStop ? (
              <Pressable
                accessibilityRole="button"
                disabled={stopping}
                onPress={stopRunningMembers}
                className={cn(
                  "min-h-[36px] justify-center rounded-full px-3 active:opacity-70",
                  stopping && "opacity-45",
                )}
              >
                <Text className="font-t3-semibold text-sm text-danger-foreground">
                  {stopping ? gt("Stopping…") : gt("Stop running members")}
                </Text>
              </Pressable>
            ) : last ? (
              <Pressable
                accessibilityRole="button"
                disabled={!canOperate || busy || active || ownedRoundId !== null}
                onPress={() => void send(last.prompt)}
                className={cn(
                  "min-h-[36px] justify-center rounded-full px-3 active:opacity-70",
                  (!canOperate || busy || active) && "opacity-40",
                )}
              >
                <Text
                  className={cn(
                    "font-t3-medium text-sm",
                    !canOperate || busy || active ? "text-foreground-muted" : "text-primary-text",
                  )}
                >
                  {gt("Another round")}
                </Text>
              </Pressable>
            ) : (
              <View />
            )}
            <Pressable
              accessibilityRole="button"
              disabled={!prompt.trim() || !canOperate || busy || active || ownedRoundId !== null}
              onPress={() => void send(prompt)}
              className={cn(
                "min-h-[36px] justify-center rounded-full px-3 active:opacity-70",
                (!prompt.trim() || !canOperate || busy || active) && "opacity-40",
              )}
            >
              <Text
                className={cn(
                  "font-t3-semibold text-sm",
                  !prompt.trim() || !canOperate || busy || active
                    ? "text-foreground-muted"
                    : "text-primary-text",
                )}
              >
                {gt("Send")}
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
      {openSheet === "members" ? (
        <DiscussionMembersSheet
          room={room}
          threads={threads}
          environmentId={environmentId}
          canOperate={canOperate}
          dispatchActive={busy || active}
          avatar={avatar}
          editRoom={editRoom}
          onClose={() => setOpenSheet(null)}
        />
      ) : null}
      {openSheet === "items" ? (
        <GroupBotWorkItemsSheet
          botApi={botClient}
          directory={bots}
          members={room.members}
          canOperate={canOperate}
          onClose={() => setOpenSheet(null)}
          openThread={(id) => openThread(ThreadId.make(id))}
        />
      ) : null}
    </SettingsScreen>
  );
}
