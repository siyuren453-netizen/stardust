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
import { useEffect, useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { resolveCustomServerConnectionFromPrepared } from "../../custom/customHttp";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { createNewTaskDraft, mergeComposerDraftContent } from "../../state/use-composer-drafts";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { buildThreadFeed } from "../../lib/threadActivity";
import { assistantAllowsDelegation, assistantAvatarPreset } from "../../custom/assistantProfiles";
import {
  editDiscussionRooms,
  watchDiscussionRooms,
  useDiscussionRooms,
  type DiscussionRoom,
} from "./room-store";

type Params = { environmentId: string; roomId?: string };
export function DiscussionRoomScreen({ route }: StaticScreenProps<Params>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const preparedOption = usePreparedConnection(environmentId);
  const syncConnection = resolveCustomServerConnectionFromPrepared(
    Option.getOrNull(preparedOption),
  );
  const syncConnectionKey = syncConnection
    ? `${syncConnection.httpBaseUrl}\0${syncConnection.authorizationHeader ?? syncConnection.dpop?.accessToken ?? syncConnection.bearerToken ?? ""}`
    : null;
  const rooms = useDiscussionRooms(environmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pulls and merges /api/custom/group-rooms when entering a discussion room online
  useEffect(() => {
    if (!syncConnection || !syncConnectionKey) return;
    const release = watchDiscussionRooms(environmentId, syncConnection);
    return release;
  }, [environmentId, syncConnection, syncConnectionKey]);
  const threads = useThreadShells();
  const assistants = threads.filter(
    (t) =>
      t.environmentId === environmentId &&
      assistantAllowsDelegation(t.assistantProfile) &&
      !t.archivedAt &&
      !t.deletedAt,
  );
  const [title, setTitle] = useState("");
  const [members, setMembers] = useState<readonly ThreadId[]>([]);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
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
  return (
    <SettingsScreen title={gt("New group chat")}>
      <ScreenScrollView
        contentContainerClassName="gap-4 px-4 py-4"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
      >
        <SettingsSection title={gt("Name")}>
          <AppTextInput
            accessibilityLabel={gt("Group name")}
            placeholder={gt("Group name")}
            value={title}
            onChangeText={setTitle}
            maxLength={100}
            className="px-4 py-3 text-foreground"
          />
        </SettingsSection>
        <SettingsSection title={gt("Members")}>
          {assistants.length === 0 ? (
            <Text className="px-4 py-3 text-foreground-muted">{gt("Add an assistant first")}</Text>
          ) : (
            assistants.map((t, index) => (
              <Pressable
                key={t.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: members.includes(t.id) }}
                onPress={() =>
                  setMembers(
                    members.includes(t.id)
                      ? members.filter((id) => id !== t.id)
                      : [...members, t.id],
                  )
                }
                className={cn(
                  "min-h-12 flex-row items-center px-4 py-3 active:opacity-75",
                  index < assistants.length - 1 && "border-b border-border",
                )}
              >
                <Text className="flex-1 text-foreground">{t.title}</Text>
                <Text className="text-primary-text">{members.includes(t.id) ? "✓" : "○"}</Text>
              </Pressable>
            ))
          )}
        </SettingsSection>
        <Pressable
          accessibilityRole="button"
          disabled={!permitted || !title.trim() || !members.length}
          className="items-center rounded-2xl bg-primary p-3 disabled:opacity-50"
          onPress={() => {
            const room = {
              id: uuidv4(),
              title: title.trim(),
              rounds: [],
              members: assistants
                .filter((t) => members.includes(t.id))
                .map((t) => ({
                  assistantId: t.id,
                  threadId: ThreadId.make(uuidv4()),
                  name: t.title,
                })),
            };
            editDiscussionRooms(environmentId, (previous) => [room, ...previous], {
              connection: syncConnection,
            });
            navigation.dispatch(
              StackActions.replace("DiscussionRoom", { environmentId, roomId: room.id }),
            );
          }}
        >
          <Text className="font-t3-semibold text-primary-foreground">
            {gt("Create group chat")}
          </Text>
        </Pressable>
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function discussionRepliesAtom(environmentId: EnvironmentId, threadIds: string) {
  return Atom.make((get) => {
    const result = new Map<string, string>();
    for (const raw of threadIds.split(",").filter(Boolean)) {
      const thread = get(
        environmentThreadDetails.threadAtom({ environmentId, threadId: ThreadId.make(raw) }),
      );
      if (!thread) continue;
      const projection = thread.projection;
      const runMessages = new Map(projection.runs.map((run) => [run.id, run.userMessageId]));
      for (const entry of buildThreadFeed(projection.visibleTurnItems, {
        attempts: projection.attempts,
        nodes: projection.nodes,
      })) {
        if (entry.type !== "message" || entry.message.role !== "assistant" || !entry.message.runId)
          continue;
        const id = runMessages.get(entry.message.runId);
        if (id && entry.message.text)
          result.set(id, [result.get(id), entry.message.text].filter(Boolean).join("\n"));
      }
    }
    return result;
  });
}

const roomRepliesByEnvironment = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((threadIds: string) => discussionRepliesAtom(environmentId, threadIds)),
);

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
  const [selected, setSelected] = useState<ThreadId | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const known = room.members.filter((m) =>
    threads.some((t) => t.environmentId === environmentId && t.id === m.threadId),
  );
  const threadIds = known.map((m) => String(m.threadId)).join(",");
  const repliesAtom = roomRepliesByEnvironment(environmentId)(threadIds);
  const answers = useAtomValue(repliesAtom);
  const last = room.rounds.at(-1);
  const transcript = (last?.replies ?? [])
    .flatMap((reply) => {
      const text = answers.get(reply.messageId) ?? reply.text;
      return text
        ? [`${room.members.find((m) => m.assistantId === reply.memberId)?.name ?? ""} · ${text}`]
        : [];
    })
    .join("\n\n");
  const runningMembers = known.flatMap((member) => {
    const thread = threads.find(
      (t) => t.environmentId === environmentId && t.id === member.threadId,
    );
    const runId = thread?.runtime?.activeRunId;
    return runId ? [{ threadId: member.threadId, runId }] : [];
  });
  const active = runningMembers.length > 0;
  const stopRunningMembers = () => {
    if (!canOperate || stopping || runningMembers.length === 0) return;
    setStopping(true);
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
      onConfirm: () => {
        if (canOperate && runningMembers.length > 0) {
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
      last?.replies.some((reply) => reply.memberId === t.id && answers.has(reply.messageId)),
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
                    round.id === last.id ? { ...round, summaryMessageId: messageId } : round,
                  ),
                }
              : r,
          ),
        { connection: syncConnection },
      );
    } else setFailure(gt("Could not send the message"));
  };
  const send = async (text: string) => {
    const question = text.trim();
    if (!question || !canOperate || busy || active) return;
    setBusy(true);
    setFailure(null);
    const target = room.members.filter((m) => !selected || m.assistantId === selected);
    const round = {
      id: uuidv4(),
      prompt: question,
      createdAt: new Date().toISOString(),
      replies: target.map((m) => ({
        memberId: m.assistantId,
        messageId: MessageId.make(uuidv4()),
      })),
    };
    const change = (edit: (r: DiscussionRoom) => DiscussionRoom) =>
      editDiscussionRooms(
        environmentId,
        (rooms) => rooms.map((r) => (r.id === room.id ? edit(r) : r)),
        { connection: syncConnection },
      );
    const submit = async () => {
      change((r) => ({ ...r, rounds: [...r.rounds, round] }));
      setPrompt("");
      await Promise.all(
        target.map(async (member, index) => {
          const source = threads.find(
            (t) => t.id === member.assistantId && t.environmentId === environmentId,
          );
          const fail = (error: string) =>
            change((r) => ({
              ...r,
              rounds: r.rounds.map((v) =>
                v.id !== round.id
                  ? v
                  : {
                      ...v,
                      replies: v.replies.map((reply) =>
                        reply.memberId === member.assistantId ? { ...reply, error } : reply,
                      ),
                    },
              ),
            }));
          if (
            !source ||
            source.deletedAt ||
            source.archivedAt ||
            !assistantAllowsDelegation(source.assistantProfile)
          ) {
            fail(gt("Assistant unavailable"));
            return;
          }
          if (!known.some((m) => m.threadId === member.threadId)) {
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
          const result = await start({
            environmentId,
            input: {
              creationSource: "mobile",
              threadId: member.threadId,
              modelSelection: source.modelSelection,
              runtimeMode: source.runtimeMode,
              interactionMode: source.interactionMode,
              message: {
                messageId: round.replies[index]!.messageId,
                role: "user",
                text: [conclusion ?? transcript, question].filter(Boolean).join("\n\n"),
                attachments: [],
              },
              dispatchMode: "start",
            },
          });
          if (result._tag === "Failure") fail(gt("Could not send the message"));
        }),
      );
    };
    await submit()
      .catch((cause: unknown) => setFailure(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false));
  };
  const project = threads.find(
    (t) => t.environmentId === environmentId && room.members.some((m) => m.assistantId === t.id),
  )?.projectId;
  const avatar = (assistantId: ThreadId, size: number) => {
    const thread = threads.find((t) => t.id === assistantId && t.environmentId === environmentId);
    return (
      <AssistantAvatarSvg
        seed={assistantId}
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
      actions={
        active && canOperate
          ? [
              {
                accessibilityLabel: gt("Stop running members"),
                icon: "stop.fill",
                destructive: true,
                loading: stopping,
                disabled: stopping,
                onPress: stopRunningMembers,
              },
            ]
          : undefined
      }
      menus={[
        {
          title: gt("Discussion actions"),
          icon: "ellipsis.circle",
          items: [
            ...(active && canOperate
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
          <View className="flex-row flex-wrap gap-1.5">
            {room.members.map((m) => (
              <Pressable
                key={m.assistantId}
                accessibilityRole="button"
                accessibilityState={{ selected: selected === m.assistantId }}
                onPress={() => setSelected(selected === m.assistantId ? null : m.assistantId)}
                className={`flex-row items-center gap-1 rounded-full border border-border px-2 py-1 ${selected === m.assistantId ? "bg-inline-skill-background" : "bg-subtle-strong"}`}
              >
                {avatar(m.assistantId, 16)}
                <Text className="text-sm text-foreground">{m.name}</Text>
              </Pressable>
            ))}
          </View>
          {room.rounds.map((round) => (
            <View key={round.id} className="gap-3">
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
                    {avatar(reply.memberId, 28)}
                    <View className="min-w-0 flex-1 gap-1">
                      <Text className="font-t3-semibold text-sm text-foreground-secondary">
                        {room.members.find((m) => m.assistantId === reply.memberId)?.name}
                      </Text>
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
        <View
          style={{ marginBottom: keyboardVisible ? 8 : Math.max(8, insets.bottom) }}
          className="mx-3 gap-2 rounded-2xl border border-border bg-card px-3 py-2"
        >
          <AppTextInput
            accessibilityLabel={gt("Follow-up question")}
            placeholder={
              selected
                ? `@${room.members.find((m) => m.assistantId === selected)?.name}`
                : gt("Ask the group")
            }
            value={prompt}
            onChangeText={setPrompt}
            multiline
            className="max-h-28 rounded-xl bg-subtle px-3 py-2 text-foreground"
          />
          <View className="flex-row items-center justify-between">
            {active && canOperate ? (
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
                disabled={!canOperate || busy || active}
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
              disabled={!prompt.trim() || !canOperate || busy || active}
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
    </SettingsScreen>
  );
}
