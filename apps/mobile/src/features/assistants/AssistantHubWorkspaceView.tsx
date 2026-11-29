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
import { StackActions, useNavigation } from "@react-navigation/native";
import { useMemo, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { useBarOverlap } from "../../components/ui/useBarInset";
import {
  AssistantAvatarSvg,
  AssistantHubPanel,
  type CreateAssistantPayload,
  type OpenAssistantPayload,
  type OpenDelegatedTaskPayload,
} from "../../custom/AssistantHubPanel";
import {
  buildMobileAssistantCards,
  createAssistantPresetDraft,
  type AssistantMood,
} from "../../custom/assistantProfiles";
import { boardShortModelName } from "../../custom/panoramicBoard";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useServerConfigs, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { startOpeningEnvironmentThread, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

const BUTLER_MOOD_META: Readonly<
  Record<AssistantMood, { readonly label: string; readonly color: string; readonly bg: string }>
> = {
  working: { label: "运行中", color: "#10B981", bg: "rgba(16, 185, 129, 0.16)" },
  waiting: { label: "待你确认", color: "#F59E0B", bg: "rgba(245, 158, 11, 0.18)" },
  error: { label: "需要注意", color: "#EF4444", bg: "rgba(239, 68, 68, 0.16)" },
  unread: { label: "有新回复", color: "#8B5CF6", bg: "rgba(139, 92, 246, 0.16)" },
  happy: { label: "就绪", color: "#10B981", bg: "rgba(16, 185, 129, 0.14)" },
  idle: { label: "常驻待命", color: "#8B5CF6", bg: "rgba(139, 92, 246, 0.14)" },
};

export interface AssistantHubWorkspaceViewProps {
  readonly mode: "workspace" | "route";
  readonly initialEnvironmentId?: EnvironmentId | null | undefined;
  readonly onBack?: (() => void) | undefined;
}

export function AssistantHubWorkspaceView(props: AssistantHubWorkspaceViewProps) {
  const navigation = useNavigation();
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabs();
  const insets = useSafeAreaInsets();
  const barOverlap = useBarOverlap();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();

  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    () => props.initialEnvironmentId ?? null,
  );
  const [creatingPreset, setCreatingPreset] = useState<AssistantPreset | null>(null);

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";

  const surfaceStyles = useMemo<{
    readonly cardStyle: ViewStyle | undefined;
    readonly butlerCardStyle: ViewStyle | undefined;
    readonly inputStyle: ViewStyle | undefined;
  }>(() => {
    if (!isRainyWindow) {
      return {
        cardStyle: undefined,
        butlerCardStyle: {
          borderColor: isDark ? "rgba(167, 139, 250, 0.42)" : "rgba(124, 58, 237, 0.28)",
        },
        inputStyle: undefined,
      };
    }
    return {
      cardStyle: {
        backgroundColor: isDark ? "#181B33D4" : "#F6F2EAD4",
        borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.16)",
      },
      butlerCardStyle: {
        backgroundColor: isDark ? "#202246DE" : "#F8F3E8DE",
        borderColor: isDark ? "rgba(167, 139, 250, 0.48)" : "rgba(124, 58, 237, 0.32)",
      },
      inputStyle: {
        backgroundColor: isDark ? "#181B33C8" : "#F6F2EAC8",
        borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.18)",
      },
    };
  }, [isDark, isRainyWindow]);

  const activeEnvironment = useMemo(() => {
    if (selectedEnvironmentId !== null) {
      const matched = environments.find((entry) => entry.environmentId === selectedEnvironmentId);
      if (matched) return matched;
    }
    return (
      environments.find((entry) => entry.connection.phase === "connected") ??
      environments[0] ??
      null
    );
  }, [environments, selectedEnvironmentId]);
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;

  const butlerSnapshot = useMemo(() => {
    const hub = buildMobileAssistantCards({
      threads,
      environmentId: activeEnvironmentId,
      includeUninstalledPresets: true,
    });
    const existing = hub.configured.find((card) => card.isButler) ?? null;
    const preset = hub.presets.find((card) => card.isButler) ?? null;
    const delegatedCount = hub.tasks.length;
    return { existing, preset, delegatedCount };
  }, [activeEnvironmentId, threads]);

  const openConversation = (environmentId: EnvironmentId, threadId: string) => {
    Keyboard.dismiss();
    startOpeningEnvironmentThread(environmentId, ThreadId.make(threadId));
    if (props.mode === "workspace" || layout.usesSplitView) {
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
      Dialog.alert("无法创建助手", "请先连接一个可用的微光主机环境。");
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
          "无法创建助手",
          errorDisplayMessage(error, m) ?? "无法准备无项目工作区，请稍后重试。",
        );
      }
      return;
    }

    const serverConfig = serverConfigs.get(environmentId) ?? null;
    const modelSelection = scheduledTaskDefaultModel(serverConfig, scratchResult.value);
    if (!modelSelection) {
      setCreatingPreset(null);
      Dialog.alert("无法创建助手", "当前环境暂无可用模型，请先在设置里检查模型提供方。");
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
          "无法创建助手",
          errorDisplayMessage(error, m) ?? "创建助手会话失败，请稍后重试。",
        );
      }
      return;
    }

    openConversation(environmentId, String(threadId));
  };

  const existingButler = butlerSnapshot.existing;
  const butlerDraft = butlerSnapshot.preset ?? createAssistantPresetDraft("butler");
  const butlerCreating = creatingPreset === "butler";

  const butlerHero = existingButler ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`打开常驻管家 ${existingButler.name}`}
      onPress={() =>
        openConversation(
          existingButler.thread.environmentId,
          existingButler.history[0]?.id ?? existingButler.thread.id,
        )
      }
      className={cn("gap-3 rounded-2xl border p-4 active:opacity-80", !isRainyWindow && "bg-card")}
      style={surfaceStyles.butlerCardStyle}
    >
      <View className="flex-row items-center gap-3.5">
        <AssistantAvatarSvg
          preset="butler"
          seed={existingButler.thread.id}
          mood={existingButler.mood}
          appearance={themeAppearance}
          size={48}
        />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <AppText
              textRole="body"
              numberOfLines={1}
              className="shrink font-t3-bold text-base text-foreground"
            >
              {existingButler.name}
            </AppText>
            <View
              className="rounded-full px-2 py-0.5"
              style={{ backgroundColor: BUTLER_MOOD_META[existingButler.mood].bg }}
            >
              <AppText
                textRole="micro"
                className="font-t3-medium"
                style={{ color: BUTLER_MOOD_META[existingButler.mood].color }}
              >
                {BUTLER_MOOD_META[existingButler.mood].label}
              </AppText>
            </View>
            {existingButler.unread ? (
              <View
                accessibilityLabel="常驻管家有未读回复"
                className="h-2.5 w-2.5 rounded-full bg-danger-foreground"
              />
            ) : null}
          </View>
          <AppText textRole="caption" numberOfLines={2} className="text-foreground-secondary">
            {existingButler.subtitle || "跨项目统筹工作、派发独立任务并持续汇总进度"}
          </AppText>
        </View>
        <SymbolView name="chevron.right" size={15} tintColorClassName="accent-chevron" />
      </View>

      <View className="flex-row items-center justify-between border-t border-border-subtle pt-2.5">
        <View className="flex-row items-center gap-2">
          <View className="flex-row items-center gap-1 rounded-full bg-subtle px-2 py-0.5">
            <SymbolView name="robot" size={11} tintColorClassName="accent-primary" />
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              总控管家
            </AppText>
          </View>
          {existingButler.modelLabel ? (
            <AppText textRole="micro" numberOfLines={1} className="text-foreground-tertiary">
              {boardShortModelName(existingButler.modelLabel)}
            </AppText>
          ) : null}
        </View>
        <AppText textRole="micro" className="text-foreground-muted">
          {existingButler.conversationCount > 1
            ? `${existingButler.conversationCount} 条对话`
            : "点击直达对话"}
          {butlerSnapshot.delegatedCount > 0 ? ` · ${butlerSnapshot.delegatedCount} 项交办` : ""}
        </AppText>
      </View>
    </Pressable>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="一键启用常驻管家"
      disabled={creatingPreset !== null}
      onPress={() =>
        void handleCreateAssistant({
          preset: "butler",
          name: butlerDraft.name,
          profile: butlerDraft.profile,
        })
      }
      className={cn(
        "flex-row items-center gap-3.5 rounded-2xl border p-4 active:opacity-80",
        !isRainyWindow && "bg-card",
        creatingPreset !== null && !butlerCreating && "opacity-60",
      )}
      style={surfaceStyles.butlerCardStyle}
    >
      <AssistantAvatarSvg preset="butler" appearance={themeAppearance} size={48} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <AppText textRole="body" className="font-t3-bold text-base text-foreground">
            {butlerDraft.name}
          </AppText>
          <View className="rounded-full bg-subtle-strong px-2 py-0.5">
            <AppText textRole="micro" className="font-t3-medium text-primary-text">
              总控推荐
            </AppText>
          </View>
        </View>
        <AppText textRole="caption" numberOfLines={2} className="text-foreground-muted">
          {butlerDraft.profile.role}
        </AppText>
      </View>
      {butlerCreating ? (
        <AppActivityIndicator colorClassName="accent-primary" />
      ) : (
        <View className="rounded-full bg-primary px-3 py-1.5">
          <AppText textRole="micro" className="font-t3-semibold text-primary-foreground">
            启用
          </AppText>
        </View>
      )}
    </Pressable>
  );

  const bottomPadding =
    props.mode === "workspace"
      ? Math.max(insets.bottom + 28, workspace?.bottomClearance ?? 96)
      : Math.max(insets.bottom + 24, 32);

  return (
    <View
      collapsable={false}
      className={cn("flex-1", isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {isRainyWindow ? <RainyWindowBackground appearance={themeAppearance} /> : null}

      {props.mode === "route" ? (
        <AppBar
          title="助手"
          subtitle={
            environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
          }
          onBack={props.onBack}
          hideBottomBorder
        />
      ) : Platform.OS === "android" ? (
        <AppBar
          title="助手"
          subtitle={
            environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
          }
          hideBottomBorder
        />
      ) : null}

      <View
        className="flex-1"
        style={{
          paddingTop: props.mode === "workspace" && Platform.OS === "ios" ? barOverlap : 0,
        }}
      >
        {environments.length > 1 ? (
          <View className="pb-1 pt-1.5">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row items-center gap-2 px-4 py-1"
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
          header={butlerHero}
          excludeButler
          cardStyle={surfaceStyles.cardStyle}
          inputStyle={surfaceStyles.inputStyle}
          bottomPadding={bottomPadding}
          onOpenAssistant={handleOpenAssistant}
          onCreateAssistant={(payload) => void handleCreateAssistant(payload)}
          onOpenDelegatedTask={handleOpenDelegatedTask}
        />
      </View>
    </View>
  );
}
