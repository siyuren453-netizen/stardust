import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { NeutralStatusMark } from "../../components/ui/NeutralStatusMark";
import {
  buildAssistantConversationItems,
  formatAssistantListTime,
  listDelegatedAssistantTasks,
  resolveFallbackConversationId,
  type AssistantConversationItem,
} from "../../custom/assistantProfiles";
import { useMobileBotClient, useMobileBotDirectory } from "../../custom/use-mobile-bots";
import { m } from "../../i18n/messages";
import { getGlimmerDepthTokens, GLIMMER_TABULAR_NUM_STYLE } from "../../lib/glimmerDepthSurface";
import { uuidv4 } from "../../lib/uuid";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../settings/settings-navigation";
import { AssistantConversationSheet } from "./AssistantConversationSheet";
import { MobileBotHomeSheet } from "./MobileBotHomeSheet";

export function ThreadBotActions(props: {
  thread: EnvironmentThreadShell;
  onPrompt: (text: string) => void;
  historyOpen?: boolean | undefined;
  onCloseHistory?: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { thread } = props;
  const environmentId = thread.environmentId;
  const threads = useThreadShells();
  const projects = useProjects();
  const root = thread.assistantProfile
    ? thread
    : threads.find(
        (entry) =>
          entry.environmentId === environmentId &&
          entry.id === thread.assistantConversationOf &&
          !entry.deletedAt &&
          entry.assistantProfile,
      );
  const select = useSelectWorkspaceDetail();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const client = useMobileBotClient(environmentId);
  const bots = useMobileBotDirectory(client, focused);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { themeAppearance, themeId, themeVariables } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const create = useAtomCommand(threadEnvironment.create);
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const creatingRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"home" | "history" | null>(null);
  const [historyOpened] = useState(() => Date.now());
  const close = () => {
    setSheet(null);
    props.onCloseHistory?.();
  };
  const isHistoryOpen = sheet === "history" || props.historyOpen === true;
  const open = (threadId: string) => {
    close();
    Keyboard.dismiss();
    if (threadId !== thread.id)
      void select({ name: "Thread", params: { environmentId, threadId } });
  };
  const start = async () => {
    if (!root || !permitted || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    const threadId = ThreadId.make(uuidv4());
    await create({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId,
        projectId: root.projectId,
        title: root.title,
        assistantConversationOf: root.id,
        modelSelection: root.modelSelection,
        runtimeMode: root.runtimeMode,
        interactionMode: root.interactionMode,
        branch: null,
        worktreePath: null,
      },
    })
      .then((result) => {
        if (result._tag === "Success") open(threadId);
      })
      .finally(() => {
        creatingRef.current = false;
        setCreating(false);
      });
  };
  if (!root) return null;

  const conversations = buildAssistantConversationItems({
    threads,
    environmentId,
    assistantThreadId: root.id,
    assistantName: root.title,
    nowMs: historyOpened,
  });

  const assistantHistoryThreads = conversations.map((item) => item.thread);
  const delegatedTasks = listDelegatedAssistantTasks(threads, [
    {
      assistant: root,
      history: assistantHistoryThreads.length > 0 ? assistantHistoryThreads : [root],
      latestActivityAt: root.updatedAt,
    },
  ]).slice(0, 3);

  const projectNameById = new Map<string, string>();
  for (const project of projects) {
    if (project.environmentId === environmentId) {
      projectNameById.set(String(project.id), project.title);
    }
  }

  const handleDeleteConversation = (item: AssistantConversationItem) => {
    if (!permitted || item.isRoot || item.id === root.id || deletingConversationId !== null) {
      return;
    }
    Dialog.confirm({
      title: gt("Delete conversation {title}?", { title: item.title || gt("Conversation") }),
      message: gt(
        "This permanently deletes this conversation. Other conversations and the assistant are kept.",
      ),
      confirmText: gt("Delete conversation"),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingConversationId(item.id);
          const result = await deleteThread({
            environmentId,
            input: { threadId: ThreadId.make(item.id) },
          });
          setDeletingConversationId((current) => (current === item.id ? null : current));
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              Dialog.alert(
                gt("Could not delete the conversation"),
                errorDisplayMessage(error, m) ?? gt("Try again in a moment."),
              );
            }
            return;
          }
          if (item.id === thread.id) {
            const fallbackConversationId = resolveFallbackConversationId({
              conversations,
              currentConversationId: thread.id,
              deletedConversationId: item.id,
              assistantThreadId: root.id,
            });
            if (fallbackConversationId !== null && fallbackConversationId !== thread.id) {
              open(fallbackConversationId);
            }
          }
        })();
      },
    });
  };

  return (
    <View style={{ gap: 8 }}>
      {/* 手机-08: 顶部 3 键动作栏（资料与规矩 / 编辑设定 / 新开对话） */}
      <View
        testID="assistant-action-bar"
        style={{
          height: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Files & rules")}
          onPress={() => {
            void Haptics.selectionAsync();
            if (client) {
              Keyboard.dismiss();
              setSheet("home");
            } else {
              Dialog.alert(gt("Files & rules"), gt("Connect to a Glimmer host first."));
            }
          }}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: 44,
            justifyContent: "center",
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <View
            style={{
              height: 32,
              borderRadius: 999,
              paddingHorizontal: 8,
              backgroundColor: tokens.surfaceSubtle,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
            }}
          >
            <SymbolView name="doc.text" size={13} tintColor={tokens.t1} />
            <AppText
              numberOfLines={1}
              style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: tokens.t1 }}
            >
              {gt("Files & rules")}
            </AppText>
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Edit settings")}
          onPress={() => {
            void Haptics.selectionAsync();
            Keyboard.dismiss();
            navigation.navigate("AssistantSettings", {
              environmentId,
              threadId: root.id,
            });
          }}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: 44,
            justifyContent: "center",
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <View
            style={{
              height: 32,
              borderRadius: 999,
              paddingHorizontal: 8,
              backgroundColor: tokens.surfaceSubtle,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
            }}
          >
            <SymbolView name="pencil" size={13} tintColor={tokens.t1} />
            <AppText
              numberOfLines={1}
              style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: tokens.t1 }}
            >
              {gt("Edit settings")}
            </AppText>
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("New conversation")}
          disabled={!permitted || creating}
          onPress={() => {
            void Haptics.selectionAsync();
            void start();
          }}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: 44,
            justifyContent: "center",
            opacity: !permitted || creating ? 0.45 : pressed ? 0.72 : 1,
          })}
        >
          <View
            style={{
              height: 32,
              borderRadius: 999,
              paddingHorizontal: 8,
              backgroundColor: tokens.surfaceSubtle,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 5,
            }}
          >
            <SymbolView name="plus" size={13} tintColor={tokens.t1} />
            <AppText
              numberOfLines={1}
              style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: tokens.t1 }}
            >
              {gt("New conversation")}
            </AppText>
          </View>
        </Pressable>
      </View>

      {/* 手机-08: 派出的独立任务单层卡片 */}
      {delegatedTasks.length > 0 ? (
        <View
          testID="assistant-dispatch-card"
          style={{
            backgroundColor: tokens.sheet,
            borderRadius: 18,
            paddingHorizontal: 13,
            paddingVertical: 2,
            borderWidth: 1,
            borderColor: tokens.line,
          }}
        >
          {delegatedTasks.map((task, index) => {
            const isApproval = task.status === "waiting" || task.status === "error";
            const stateKind = isApproval
              ? "approval"
              : task.status === "running"
                ? "running"
                : "done";
            const stateLabel = isApproval
              ? gt("Awaiting approval")
              : task.status === "running"
                ? gt("In progress")
                : gt("Completed");
            const projectName =
              "projectId" in task.thread && typeof task.thread.projectId === "string"
                ? projectNameById.get(task.thread.projectId)
                : undefined;
            const subtitle = [projectName, task.thread.assistantReply?.text?.trim()]
              .filter(Boolean)
              .join(" · ");
            const timeText = formatAssistantListTime(task.thread.updatedAt, historyOpened);

            return (
              <Pressable
                key={task.key}
                accessibilityRole="button"
                accessibilityLabel={displayThreadTitle(task.thread.title, messages)}
                onPress={() => {
                  void Haptics.selectionAsync();
                  open(task.thread.id);
                }}
                style={({ pressed }) => ({
                  minHeight: 54,
                  paddingVertical: 9,
                  gap: 3,
                  borderTopWidth: index > 0 ? 1 : 0,
                  borderTopColor: tokens.line,
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <ProviderIcon provider={task.thread.modelSelection.instanceId} size={16} />
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 14.5,
                        lineHeight: 19,
                        fontWeight: "500",
                        color: tokens.t1,
                        flexShrink: 1,
                      }}
                    >
                      {displayThreadTitle(task.thread.title, messages)}
                    </AppText>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <NeutralStatusMark
                      kind={stateKind}
                      appearance={themeAppearance}
                      size={isApproval ? 13 : 12}
                    />
                    <AppText
                      style={{
                        fontSize: 12.5,
                        lineHeight: 16,
                        fontWeight: isApproval ? "500" : "400",
                        color: isApproval ? tokens.t1 : tokens.t2,
                      }}
                    >
                      {stateLabel}
                    </AppText>
                    <SymbolView name="chevron.right" size={12} tintColor={tokens.t3} />
                  </View>
                </View>

                <View
                  style={{
                    paddingLeft: 22,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <AppText
                    numberOfLines={1}
                    style={{ fontSize: 13, lineHeight: 17, color: tokens.t2, flex: 1 }}
                  >
                    {subtitle || stateLabel}
                  </AppText>
                  {timeText ? (
                    <AppText
                      style={[
                        GLIMMER_TABULAR_NUM_STYLE,
                        { fontSize: 12.5, lineHeight: 16, color: tokens.t3 },
                      ]}
                    >
                      {timeText}
                    </AppText>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {sheet === "home" && client ? (
        <MobileBotHomeSheet
          botApi={client}
          root={root}
          directory={bots}
          canOperate={permitted}
          onClose={close}
          openThread={open}
          onPrompt={(text) => {
            close();
            props.onPrompt(text);
          }}
          onScheduleSettings={() => {
            close();
            openSettings(navigation, "SettingsScheduledTasks");
          }}
        />
      ) : null}

      <AssistantConversationSheet
        open={isHistoryOpen}
        assistantName={root.title}
        conversations={conversations}
        currentConversationId={thread.id}
        appearance={themeAppearance}
        isRainyWindow={themeId === "rainy-window"}
        themeVariables={themeVariables}
        canOperate={permitted}
        startingConversation={creating}
        deletingConversationId={deletingConversationId}
        onSelectConversation={open}
        onStartNewConversation={() => void start()}
        onDeleteConversation={handleDeleteConversation}
        onClose={close}
      />
    </View>
  );
}
