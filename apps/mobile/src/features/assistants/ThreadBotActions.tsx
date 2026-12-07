import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import * as Dialog from "../../components/ui/Dialog";
import { MobileBotAvatar } from "../../custom/AssistantHubPanel";
import {
  assistantAvatarPreset,
  buildAssistantConversationItems,
  resolveFallbackConversationId,
  type AssistantConversationItem,
} from "../../custom/assistantProfiles";
import { useMobileBotClient, useMobileBotDirectory } from "../../custom/use-mobile-bots";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { openSettings } from "../settings/settings-navigation";
import { AssistantConversationSheet } from "./AssistantConversationSheet";
import { MobileBotHomeSheet } from "./MobileBotHomeSheet";
import { BotAction } from "./MobileBotSheetControls";

export function ThreadBotActions(props: {
  thread: EnvironmentThreadShell;
  onPrompt: (text: string) => void;
}) {
  const gt = useGT();
  const { thread } = props;
  const environmentId = thread.environmentId;
  const threads = useThreadShells();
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
  const bot = bots.find((entry) => entry.threadId === root?.id);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { themeAppearance, themeId, themeVariables } = useAppearancePreferences();
  const create = useAtomCommand(threadEnvironment.create);
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const creatingRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"home" | "history" | null>(null);
  const [historyOpened, setHistoryOpened] = useState(0);
  const close = () => setSheet(null);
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
  const conversations =
    sheet === "history"
      ? buildAssistantConversationItems({
          threads,
          environmentId,
          assistantThreadId: root.id,
          assistantName: root.title,
          nowMs: historyOpened,
        })
      : [];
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
    <>
      <View className="flex-row flex-wrap items-center gap-2">
        <BotAction
          label={gt("Bot Home")}
          onPress={() => {
            if (client) {
              Keyboard.dismiss();
              setSheet("home");
            } else {
              Dialog.alert(gt("Bot Home"), gt("Connect to a Glimmer host first."));
            }
          }}
        >
          <View>
            <MobileBotAvatar
              bot={bot}
              botClient={client}
              preset={assistantAvatarPreset(root.assistantProfile)}
              seed={root.id}
              size={24}
              hideStatusDot
            />
            {bot?.needsYouCount ? (
              <View
                accessibilityLabel={gt("Needs you")}
                className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-danger-foreground"
              />
            ) : null}
          </View>
        </BotAction>
        <BotAction
          label={gt("Conversation history")}
          onPress={() => {
            Keyboard.dismiss();
            setHistoryOpened(Date.now());
            setSheet("history");
          }}
        />
        <BotAction
          label={gt("New conversation")}
          disabled={!permitted || creating}
          onPress={() => void start()}
        />
      </View>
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
        open={sheet === "history"}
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
    </>
  );
}
