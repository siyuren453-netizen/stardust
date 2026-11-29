import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  ThreadId,
  type AssistantPreset,
} from "@t3tools/contracts";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenContent } from "../../components/ui/ScreenContent";
import {
  AssistantHubPanel,
  type CreateAssistantPayload,
  type OpenAssistantPayload,
  type OpenDelegatedTaskPayload,
} from "../../custom";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { useServerConfigs, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { startOpeningEnvironmentThread, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";

export type AssistantHubRouteParams = {
  readonly environmentId?: string | string[];
};

function firstParam(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw !== undefined && raw.trim().length > 0 ? raw.trim() : null;
}

export function AssistantHubRouteScreen({
  route,
}: StaticScreenProps<AssistantHubRouteParams | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const { themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();

  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });

  const routeEnvironmentRaw = firstParam(route.params?.environmentId);
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(() =>
    routeEnvironmentRaw ? EnvironmentId.make(routeEnvironmentRaw) : null,
  );
  const [creatingPreset, setCreatingPreset] = useState<AssistantPreset | null>(null);

  const selectedEnvironment =
    selectedEnvironmentId !== null
      ? (environments.find((entry) => entry.environmentId === selectedEnvironmentId) ?? null)
      : null;
  const fallbackEnvironment =
    environments.find((entry) => entry.connection.phase === "connected") ?? environments[0] ?? null;
  const activeEnvironment = selectedEnvironment ?? fallbackEnvironment;
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;

  const goBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.getParent()?.goBack();
    }
  };

  const openConversation = (environmentId: EnvironmentId, threadId: string) => {
    startOpeningEnvironmentThread(environmentId, ThreadId.make(threadId));
    if (layout.usesSplitView) {
      selectDetail({
        name: "Thread",
        params: {
          environmentId: String(environmentId),
          threadId,
        },
      });
      return;
    }
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(environmentId),
        threadId,
      }),
    );
  };

  const handleOpenAssistant = (payload: OpenAssistantPayload) => {
    openConversation(payload.environmentId, payload.latestConversationId);
  };

  const handleOpenDelegatedTask = (payload: OpenDelegatedTaskPayload) => {
    openConversation(payload.environmentId, payload.threadId);
  };

  const handleCreateAssistant = async (payload: CreateAssistantPayload) => {
    if (creatingPreset !== null) return;
    if (!activeEnvironment || activeEnvironment.connection.phase !== "connected") {
      Dialog.alert(gt("无法创建助手"), gt("请先连接一个可用的微光主机环境。"));
      return;
    }

    const environmentId = activeEnvironment.environmentId;
    setCreatingPreset(payload.preset);

    const scratchResult = await openScratch({ environmentId, input: {} });
    if (scratchResult._tag === "Failure") {
      setCreatingPreset(null);
      if (!isAtomCommandInterrupted(scratchResult)) {
        const error = squashAtomCommandFailure(scratchResult);
        Dialog.alert(
          gt("无法创建助手"),
          errorDisplayMessage(error, m) ?? gt("无法准备无项目工作区，请稍后重试。"),
        );
      }
      return;
    }

    const serverConfig = serverConfigs.get(environmentId) ?? null;
    const modelSelection = scheduledTaskDefaultModel(serverConfig, scratchResult.value);
    if (!modelSelection) {
      setCreatingPreset(null);
      Dialog.alert(gt("无法创建助手"), gt("当前环境暂无可用模型，请先在设置里检查模型提供方。"));
      return;
    }

    const runtimeMode = serverConfig?.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE;
    const threadId = ThreadId.make(uuidv4());
    const createResult = await createThread({
      environmentId,
      input: {
        creationSource: "mobile",
        threadId,
        projectId: scratchResult.value.id,
        title: payload.name,
        assistantProfile: payload.profile,
        modelSelection,
        runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    setCreatingPreset(null);

    if (createResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(createResult)) {
        const error = squashAtomCommandFailure(createResult);
        Dialog.alert(
          gt("无法创建助手"),
          errorDisplayMessage(error, m) ?? gt("创建助手会话失败，请稍后重试。"),
        );
      }
      return;
    }

    openConversation(environmentId, String(threadId));
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={gt("助手")}
        subtitle={
          environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
        }
        onBack={goBack}
        hideBottomBorder
      />

      <ScreenContent>
        {environments.length > 1 ? (
          <View className="border-b border-border-subtle">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row items-center gap-2 px-4 py-2.5"
            >
              {environments.map((entry) => (
                <Chip
                  key={entry.environmentId}
                  label={entry.label}
                  selected={entry.environmentId === activeEnvironmentId}
                  onPress={() => setSelectedEnvironmentId(entry.environmentId)}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        <AssistantHubPanel
          threads={threads}
          environmentId={activeEnvironmentId}
          appearance={themeAppearance}
          creatingPreset={creatingPreset}
          onOpenAssistant={handleOpenAssistant}
          onCreateAssistant={(payload) => void handleCreateAssistant(payload)}
          onOpenDelegatedTask={handleOpenDelegatedTask}
        />
      </ScreenContent>
    </View>
  );
}
