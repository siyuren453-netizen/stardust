/* oxlint-disable t3code/no-untranslated-copy -- custom mobile assistant hub workspace view intentionally renders concise Chinese UI copy */
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  EnvironmentId,
  MessageId,
  ThreadId,
  type AssistantPreset,
  type ModelSelection,
  type RuntimeMode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  AppState,
  BackHandler,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  View,
  type ViewStyle,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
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
  collectMobileAssistantFamilyRoots,
  createAssistantPresetDraft,
  recordMobileLocalVisit,
  type AssistantMood,
} from "../../custom/assistantProfiles";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import {
  buildThreadFeed,
  createThreadFeedCache,
  type ThreadFeedEntry,
} from "../../lib/threadActivity";
import { uuidv4 } from "../../lib/uuid";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs, useThreadShell, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import {
  startOpeningEnvironmentThread,
  threadEnvironment,
  threadFamilies,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { RainyWindowBackground } from "../threads/RainyWindowBackground";

const mobileAssistantVisitStore = new Map<string, string>();

function snapshotMobileAssistantVisits(): Record<string, string> {
  return Object.fromEntries(mobileAssistantVisitStore);
}

function recordMobileAssistantVisits(
  environmentId: EnvironmentId,
  threadIds: ReadonlyArray<string>,
  visitedAt: string,
): Record<string, string> {
  let next = snapshotMobileAssistantVisits();
  for (const id of threadIds) {
    next = recordMobileLocalVisit(next, `${environmentId}:${id}`, visitedAt);
  }
  for (const [key, value] of Object.entries(next)) {
    mobileAssistantVisitStore.set(key, value);
  }
  return next;
}

interface ActiveMobileAssistantChat {
  readonly environmentId: EnvironmentId;
  readonly assistantThreadId: string;
  readonly conversationThreadId: string;
  readonly name: string;
  readonly role: string;
  readonly preset?: AssistantPreset | undefined;
  readonly isButler: boolean;
}

function moodDotColor(mood: AssistantMood): string | null {
  if (mood === "waiting") return "#F59E0B";
  if (mood === "error") return "#EF4444";
  if (mood === "working") return "#10B981";
  if (mood === "unread") return "#6366F1";
  return null;
}

function formatMessageTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const hours = String(parsed.getHours()).padStart(2, "0");
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  const now = new Date();
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) return `${hours}:${minutes}`;
  return `${parsed.getMonth() + 1}月${parsed.getDate()}日 ${hours}:${minutes}`;
}

function formatRunDurationText(
  startedAt: DateTime.Utc | null | undefined,
  completedAt: DateTime.Utc | null | undefined,
): string | null {
  if (!startedAt || !completedAt) return null;
  const startMs = DateTime.toEpochMillis(startedAt);
  const endMs = DateTime.toEpochMillis(completedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  const totalSec = Math.max(1, Math.round((endMs - startMs) / 1000));
  if (totalSec < 60) return `处理了 ${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `处理了 ${mins}m${String(secs).padStart(2, "0")}s`;
}

type MobileChatBubbleEntry = Extract<ThreadFeedEntry, { type: "message" | "sent-message" }>;

function isVisibleChatBubbleEntry(entry: ThreadFeedEntry): entry is MobileChatBubbleEntry {
  return (
    (entry.type === "message" && entry.message.text.trim().length > 0) ||
    (entry.type === "sent-message" && entry.text.trim().length > 0)
  );
}

function MobileAssistantConversationView(props: {
  readonly mode: "workspace" | "route";
  readonly chat: ActiveMobileAssistantChat;
  readonly isRainyWindow: boolean;
  readonly themeAppearance: "light" | "dark";
  readonly cardStyle: ViewStyle | undefined;
  readonly inputStyle: ViewStyle | undefined;
  readonly bottomClearance: number;
  readonly topOverlap: number;
  readonly onBack: () => void;
  readonly onOpenFullThread: () => void;
}) {
  const { onBack } = props;
  const insets = useSafeAreaInsets();
  const markdownStyles = useMarkdownPreviewStyles();
  const threadId = ThreadId.make(props.chat.conversationThreadId);
  const threadShell = useThreadShell({ environmentId: props.chat.environmentId, threadId });
  const threadState = useEnvironmentThread(props.chat.environmentId, threadId);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [feedCache] = useState(() => createThreadFeedCache());
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  const projection = Option.getOrNull(threadState.data);
  const feed = projection
    ? buildThreadFeed(projection.visibleTurnItems, {
        cache: feedCache,
        attempts: projection.attempts,
        nodes: projection.nodes,
      })
    : [];

  const durationByRunId = new Map<string, string>();
  if (projection) {
    for (const run of projection.runs) {
      const label = formatRunDurationText(run.startedAt ?? run.requestedAt, run.completedAt);
      if (label) durationByRunId.set(String(run.id), label);
    }
  }

  const activeRun =
    projection?.runs.find(
      (run) =>
        run.status === "preparing" ||
        run.status === "queued" ||
        run.status === "starting" ||
        run.status === "running" ||
        run.status === "waiting",
    ) ?? null;
  const runtimeActive = threadRuntimeIsActive(threadShell?.runtime) || activeRun !== null;
  const activeRunId = threadShell?.runtime?.activeRunId ?? activeRun?.id ?? null;
  const hasPendingApproval =
    (projection?.runtimeRequests.some((req) => req.status === "pending") ?? false) ||
    threadShell?.hasPendingApprovals === true ||
    threadShell?.hasPendingUserInput === true;
  const chatBubbles = feed.filter(isVisibleChatBubbleEntry);
  const bubbleCount = chatBubbles.length;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the newest message whenever the conversation feed grows
  useEffect(() => {
    if (bubbleCount === 0) return;
    const timer = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [bubbleCount]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- maps Android hardware back to closing the inline assistant conversation back to the list
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (trimmed.length === 0 || sending) return;
    const modelSelection: ModelSelection | undefined = projection?.thread.modelSelection;
    const runtimeMode: RuntimeMode = projection?.thread.runtimeMode ?? DEFAULT_RUNTIME_MODE;
    if (!modelSelection) {
      Dialog.alert("无法发送", "会话仍在加载，请稍候再试或点击右上角打开完整会话。");
      return;
    }
    setSending(true);
    setDraft("");
    const result = await startTurn({
      environmentId: props.chat.environmentId,
      input: {
        creationSource: "mobile",
        threadId,
        message: {
          messageId: MessageId.make(uuidv4()),
          role: "user",
          text: trimmed,
          attachments: [],
        },
        modelSelection,
        runtimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        createdAt: new Date().toISOString(),
      },
    });
    setSending(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      setDraft(trimmed);
      const error = squashAtomCommandFailure(result);
      Dialog.alert("发送失败", errorDisplayMessage(error, m) ?? "请稍后重试。");
    }
  };

  const handleStop = async () => {
    if (!activeRunId) return;
    await interruptTurn({
      environmentId: props.chat.environmentId,
      input: {
        threadId,
        runId: activeRunId,
      },
    });
  };

  const openFullAction: AppBarAction = {
    accessibilityLabel: "打开完整会话",
    icon: "arrow.up.right",
    onPress: props.onOpenFullThread,
  };

  const showCustomIosBar = props.mode === "workspace" && Platform.OS === "ios";
  const composerBottomPad =
    props.mode === "workspace"
      ? Math.max(insets.bottom + 12, props.bottomClearance)
      : Math.max(insets.bottom + 12, 16);

  return (
    <View
      collapsable={false}
      className={cn("flex-1", props.isRainyWindow ? "bg-transparent" : "bg-screen")}
    >
      {props.isRainyWindow ? <RainyWindowBackground appearance={props.themeAppearance} /> : null}

      {!showCustomIosBar ? (
        <AppBar
          title={props.chat.name}
          titleContent={
            <View className="flex-row items-center gap-2">
              <AssistantAvatarSvg
                preset={props.chat.preset}
                seed={props.chat.assistantThreadId}
                appearance={props.themeAppearance}
                size={26}
                hideStatusDot
              />
              <AppText
                textRole="body"
                numberOfLines={1}
                className="shrink font-t3-semibold text-foreground"
              >
                {props.chat.name}
              </AppText>
            </View>
          }
          onBack={props.onBack}
          actions={[openFullAction]}
          hideBottomBorder
        />
      ) : null}

      <KeyboardAvoidingView
        automaticOffset
        behavior="padding"
        className="flex-1"
        style={{ paddingTop: showCustomIosBar ? props.topOverlap : 0 }}
      >
        {showCustomIosBar ? (
          <View className="flex-row items-center justify-between border-b border-border-subtle/50 px-3 py-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="返回助手列表"
                onPress={props.onBack}
                hitSlop={8}
                className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView name="chevron.left" size={18} tintColorClassName="accent-foreground" />
              </Pressable>
              <AssistantAvatarSvg
                preset={props.chat.preset}
                seed={props.chat.assistantThreadId}
                appearance={props.themeAppearance}
                size={28}
                hideStatusDot
              />
              <AppText
                textRole="body"
                numberOfLines={1}
                className="shrink font-t3-semibold text-base text-foreground"
              >
                {props.chat.name}
              </AppText>
              {props.chat.isButler ? (
                <View className="rounded bg-subtle-strong px-1.5 py-0.5">
                  <AppText
                    textRole="micro"
                    className="text-[10px] font-t3-medium text-foreground-muted"
                  >
                    常驻
                  </AppText>
                </View>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="打开完整会话"
              onPress={props.onOpenFullThread}
              hitSlop={8}
              className="h-9 w-9 items-center justify-center rounded-full active:opacity-65"
            >
              <SymbolView name="arrow.up.right" size={17} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        ) : null}

        <ScrollView
          ref={scrollRef}
          className="flex-1"
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerClassName="gap-4 px-4 py-4"
        >
          {projection === null ? (
            <View className="items-center justify-center py-12">
              <AppActivityIndicator colorClassName="accent-primary" />
            </View>
          ) : chatBubbles.length === 0 ? (
            <View className="items-center gap-3 px-4 py-12">
              <AssistantAvatarSvg
                preset={props.chat.preset}
                seed={props.chat.assistantThreadId}
                appearance={props.themeAppearance}
                size={56}
                hideStatusDot
              />
              <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
                {props.chat.name}
              </AppText>
              {props.chat.role.length > 0 ? (
                <AppText textRole="caption" className="text-center leading-5 text-foreground-muted">
                  {props.chat.role}
                </AppText>
              ) : null}
            </View>
          ) : (
            chatBubbles.map((entry) => {
              if (entry.type === "message" && entry.message.role === "user") {
                return (
                  <View key={entry.id} className="max-w-[82%] self-end">
                    <View className="rounded-3xl rounded-tr-md bg-user-bubble px-4 py-2.5">
                      <AppText selectable className="text-sm leading-5 text-user-bubble-foreground">
                        {entry.message.text}
                      </AppText>
                    </View>
                  </View>
                );
              }
              const bodyText = entry.type === "sent-message" ? entry.text : entry.message.text;
              const runId = entry.type === "sent-message" ? entry.runId : entry.message.runId;
              const durationText = runId ? (durationByRunId.get(String(runId)) ?? null) : null;
              const timeLabel = formatMessageTime(entry.createdAt);
              return (
                <View key={entry.id} className="flex-row items-start gap-2.5 pr-4">
                  <View className="pt-0.5">
                    <AssistantAvatarSvg
                      preset={props.chat.preset}
                      seed={props.chat.assistantThreadId}
                      appearance={props.themeAppearance}
                      size={28}
                      hideStatusDot
                    />
                  </View>
                  <View className="min-w-0 flex-1 gap-1">
                    <View className="flex-row items-center gap-1.5 px-0.5">
                      <AppText
                        textRole="micro"
                        className="font-t3-medium text-foreground-secondary"
                      >
                        {props.chat.name}
                      </AppText>
                      {timeLabel ? (
                        <AppText textRole="micro" className="tabular-nums text-foreground-tertiary">
                          {timeLabel}
                        </AppText>
                      ) : null}
                    </View>
                    <View
                      className={cn(
                        "rounded-2xl rounded-tl-md border px-3.5 py-2.5",
                        !props.cardStyle && "border-border-subtle/75 bg-card",
                      )}
                      style={props.cardStyle}
                    >
                      {durationText ? (
                        <View className="mb-1.5 flex-row items-center gap-1">
                          <SymbolView
                            name="checkmark"
                            size={11}
                            tintColorClassName="accent-icon-muted"
                          />
                          <AppText textRole="micro" className="tabular-nums text-foreground-muted">
                            {durationText}
                          </AppText>
                        </View>
                      ) : null}
                      <SelectableMarkdownText
                        markdown={bodyText}
                        textStyle={markdownStyles.nativeTextStyle}
                        preserveSoftBreaks
                      />
                    </View>
                  </View>
                </View>
              );
            })
          )}

          {hasPendingApproval ? (
            <Pressable
              accessibilityRole="button"
              onPress={props.onOpenFullThread}
              className="flex-row items-center justify-between rounded-2xl border border-warning/40 bg-warning/12 px-3.5 py-2.5 active:opacity-75"
            >
              <AppText textRole="caption" className="font-t3-medium text-warning-foreground">
                有待确认操作，点此前往完整会话处理
              </AppText>
              <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-foreground" />
            </Pressable>
          ) : null}

          {runtimeActive ? (
            <View className="flex-row items-center gap-2 pl-10">
              <AppActivityIndicator colorClassName="accent-icon-muted" />
              <AppText textRole="caption" className="text-foreground-muted">
                正在处理…
              </AppText>
            </View>
          ) : null}
        </ScrollView>

        <View className="px-3.5 pt-2" style={{ paddingBottom: composerBottomPad }}>
          <View
            className={cn(
              "flex-row items-end gap-2 rounded-3xl border px-3 py-2",
              !props.inputStyle && "border-input-border bg-input",
            )}
            style={props.inputStyle}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="更多功能或附件（打开完整会话）"
              onPress={props.onOpenFullThread}
              hitSlop={6}
              className="mb-0.5 h-8 w-8 items-center justify-center rounded-full active:opacity-65"
            >
              <SymbolView name="plus" size={17} tintColorClassName="accent-icon-muted" />
            </Pressable>
            <AppTextInput
              multiline
              accessibilityLabel={`发消息到 ${props.chat.name}`}
              value={draft}
              onChangeText={setDraft}
              placeholder={`发消息到 ${props.chat.name}`}
              className="max-h-28 min-h-8 flex-1 border-0 bg-transparent px-0 py-1 text-sm"
            />
            {runtimeActive && activeRunId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="停止回复"
                onPress={() => void handleStop()}
                className="mb-0.5 h-8 w-8 items-center justify-center rounded-full bg-subtle-strong active:opacity-75"
              >
                <SymbolView name="stop.fill" size={12} tintColorClassName="accent-foreground" />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="发送消息"
                disabled={sending || draft.trim().length === 0}
                onPress={() => void handleSend()}
                className={cn(
                  "mb-0.5 h-8 w-8 items-center justify-center rounded-full active:opacity-75",
                  draft.trim().length > 0 && !sending
                    ? "bg-primary"
                    : "bg-subtle-strong opacity-60",
                )}
              >
                {sending ? (
                  <AppActivityIndicator colorClassName="accent-primary-foreground" />
                ) : (
                  <SymbolView
                    name="arrow.up"
                    size={15}
                    tintColorClassName={
                      draft.trim().length > 0 ? "accent-primary-foreground" : "accent-icon-muted"
                    }
                  />
                )}
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

export interface AssistantHubWorkspaceViewProps {
  readonly mode: "workspace" | "route";
  readonly initialEnvironmentId?: EnvironmentId | null | undefined;
  readonly onBack?: (() => void) | undefined;
}

export function AssistantHubWorkspaceView(props: AssistantHubWorkspaceViewProps) {
  const navigation = useNavigation();
  const isFocused = useIsFocused();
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const [activeChat, setActiveChat] = useState<ActiveMobileAssistantChat | null>(null);
  const [localVisitsByKey, setLocalVisitsByKey] = useState<Record<string, string>>(
    snapshotMobileAssistantVisits,
  );
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active");
  const prevResumeActiveRef = useRef(isFocused && AppState.currentState === "active");

  const isRainyWindow = themeId === "rainy-window";
  const isDark = themeAppearance === "dark";

  const surfaceStyles: {
    readonly cardStyle: ViewStyle | undefined;
    readonly butlerTileStyle: ViewStyle | undefined;
    readonly inputStyle: ViewStyle | undefined;
  } = !isRainyWindow
    ? {
        cardStyle: undefined,
        butlerTileStyle: {
          borderColor: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15, 23, 42, 0.08)",
        },
        inputStyle: undefined,
      }
    : {
        cardStyle: {
          backgroundColor: isDark ? "#181B33D4" : "#F6F2EAD4",
          borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.16)",
        },
        butlerTileStyle: {
          backgroundColor: isDark ? "#202246DE" : "#F8F3E8DE",
          borderColor: isDark ? "rgba(165, 178, 225, 0.24)" : "rgba(120, 108, 92, 0.2)",
        },
        inputStyle: {
          backgroundColor: isDark ? "#181B33C8" : "#F6F2EAC8",
          borderColor: isDark ? "rgba(165, 178, 225, 0.2)" : "rgba(120, 108, 92, 0.18)",
        },
      };

  const activeEnvironment =
    (selectedEnvironmentId !== null
      ? environments.find((entry) => entry.environmentId === selectedEnvironmentId)
      : undefined) ??
    environments.find((entry) => entry.connection.phase === "connected") ??
    environments[0] ??
    null;
  const activeEnvironmentId = activeEnvironment?.environmentId ?? null;

  const hubSnapshot = buildMobileAssistantCards({
    threads,
    environmentId: activeEnvironmentId,
    localVisitsByKey,
    includeUninstalledPresets: true,
  });
  const existingButler = hubSnapshot.configured.find((card) => card.isButler) ?? null;
  const butlerPreset = hubSnapshot.presets.find((card) => card.isButler) ?? null;
  const familyRootsKey = JSON.stringify(collectMobileAssistantFamilyRoots(hubSnapshot.groups));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes AppState foreground transitions to refresh delegated task families on resume
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppActive(nextState === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts assistant and conversation thread families so delegated child tasks stay hydrated on mobile
  useEffect(() => {
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    if (roots.length === 0) return;
    const releases = roots.map((ref) =>
      threadFamilies.mount(appAtomRegistry, ref.environmentId, ref.threadId),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [familyRootsKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes assistant delegated task families whenever this view gains focus or returns to foreground
  useEffect(() => {
    const activeNow = isFocused && appActive;
    const wasActive = prevResumeActiveRef.current;
    prevResumeActiveRef.current = activeNow;
    if (!activeNow || wasActive) return;
    const roots = JSON.parse(familyRootsKey) as ScopedThreadRef[];
    for (const ref of roots) {
      threadFamilies.refresh(appAtomRegistry, ref.environmentId, ref.threadId);
    }
  }, [appActive, familyRootsKey, isFocused]);

  const markVisited = (environmentId: EnvironmentId, threadIds: ReadonlyArray<string>) => {
    const next = recordMobileAssistantVisits(environmentId, threadIds, new Date().toISOString());
    setLocalVisitsByKey(next);
  };

  const openFullThread = (environmentId: EnvironmentId, threadId: string) => {
    Keyboard.dismiss();
    markVisited(environmentId, [threadId]);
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

  const openAssistantChat = (chat: ActiveMobileAssistantChat) => {
    Keyboard.dismiss();
    markVisited(chat.environmentId, [chat.assistantThreadId, chat.conversationThreadId]);
    startOpeningEnvironmentThread(chat.environmentId, ThreadId.make(chat.conversationThreadId));
    if (layout.usesSplitView) {
      openFullThread(chat.environmentId, chat.conversationThreadId);
      return;
    }
    setActiveChat(chat);
  };

  const handleOpenAssistant = (payload: OpenAssistantPayload) => {
    const profile = payload.assistant.assistantProfile;
    const isButler = profile?.kind === "butler";
    openAssistantChat({
      environmentId: payload.environmentId,
      assistantThreadId: payload.threadId,
      conversationThreadId: payload.latestConversationId,
      name: payload.assistant.title,
      role: profile?.role ?? "",
      preset: isButler ? "butler" : profile?.preset,
      isButler,
    });
  };

  const handleOpenDelegatedTask = (payload: OpenDelegatedTaskPayload) => {
    markVisited(payload.environmentId, [payload.threadId]);
    openFullThread(payload.environmentId, payload.threadId);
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

    setPresetPickerOpen(false);
    openAssistantChat({
      environmentId,
      assistantThreadId: String(threadId),
      conversationThreadId: String(threadId),
      name: payload.name,
      role: payload.profile.role,
      preset: payload.preset,
      isButler: payload.profile.kind === "butler",
    });
  };

  const bottomPadding =
    props.mode === "workspace"
      ? Math.max(insets.bottom + 36, (workspace?.bottomClearance ?? 96) + 20)
      : Math.max(insets.bottom + 28, 36);

  if (activeChat !== null) {
    return (
      <MobileAssistantConversationView
        mode={props.mode}
        chat={activeChat}
        isRainyWindow={isRainyWindow}
        themeAppearance={themeAppearance}
        cardStyle={surfaceStyles.cardStyle}
        inputStyle={surfaceStyles.inputStyle}
        bottomClearance={workspace?.bottomClearance ?? 24}
        topOverlap={barOverlap}
        onBack={() => setActiveChat(null)}
        onOpenFullThread={() =>
          openFullThread(activeChat.environmentId, activeChat.conversationThreadId)
        }
      />
    );
  }

  const butlerDraft = butlerPreset ?? createAssistantPresetDraft("butler");
  const butlerCreating = creatingPreset === "butler";
  const butlerStatusColor = existingButler ? moodDotColor(existingButler.mood) : null;

  const toggleSearch = () => {
    setSearchOpen((current) => {
      if (current) setSearchQuery("");
      return !current;
    });
  };

  const listBarActions: ReadonlyArray<AppBarAction> = [
    {
      accessibilityLabel: searchOpen ? "关闭搜索" : "搜索助手或交办任务",
      icon: searchOpen ? "xmark" : "magnifyingglass",
      selected: searchOpen,
      onPress: toggleSearch,
    },
    {
      accessibilityLabel: "添置专长助手",
      icon: "plus",
      onPress: () => setPresetPickerOpen(true),
    },
  ];

  const butlerHero = (
    <View className="items-center pb-3 pt-2">
      {existingButler ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`打开常驻管家 ${existingButler.name}`}
          onPress={() => {
            const targetConversationId = existingButler.history[0]?.id ?? existingButler.thread.id;
            openAssistantChat({
              environmentId: existingButler.thread.environmentId,
              assistantThreadId: existingButler.thread.id,
              conversationThreadId: targetConversationId,
              name: existingButler.name,
              role: existingButler.role,
              preset: "butler",
              isButler: true,
            });
          }}
          className={cn(
            "relative w-[114px] items-center gap-2 rounded-3xl border px-3 py-3.5 active:opacity-75",
            !isRainyWindow && "bg-card",
          )}
          style={surfaceStyles.butlerTileStyle}
        >
          {butlerStatusColor ? (
            <View
              className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full"
              style={{ backgroundColor: butlerStatusColor }}
            />
          ) : null}
          <AssistantAvatarSvg
            preset="butler"
            seed={existingButler.thread.id}
            mood={existingButler.mood}
            appearance={themeAppearance}
            size={56}
            hideStatusDot
          />
          <AppText
            textRole="footnote"
            numberOfLines={1}
            className="font-t3-semibold text-foreground"
          >
            {existingButler.name}
          </AppText>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="启用常驻管家"
          disabled={creatingPreset !== null}
          onPress={() =>
            void handleCreateAssistant({
              preset: "butler",
              name: butlerDraft.name,
              profile: butlerDraft.profile,
            })
          }
          className={cn(
            "w-[114px] items-center gap-2 rounded-3xl border px-3 py-3.5 active:opacity-75",
            !isRainyWindow && "bg-card",
            creatingPreset !== null && !butlerCreating && "opacity-60",
          )}
          style={surfaceStyles.butlerTileStyle}
        >
          {butlerCreating ? (
            <View className="h-[56px] w-[56px] items-center justify-center">
              <AppActivityIndicator colorClassName="accent-primary" />
            </View>
          ) : (
            <AssistantAvatarSvg
              preset="butler"
              appearance={themeAppearance}
              size={56}
              hideStatusDot
            />
          )}
          <View className="items-center gap-0.5">
            <AppText
              textRole="footnote"
              numberOfLines={1}
              className="font-t3-semibold text-foreground"
            >
              {butlerDraft.name}
            </AppText>
            <AppText textRole="micro" className="text-primary-text">
              轻点启用
            </AppText>
          </View>
        </Pressable>
      )}
    </View>
  );

  const showIosWorkspaceBar = props.mode === "workspace" && Platform.OS === "ios";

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
          actions={listBarActions}
          hideBottomBorder
        />
      ) : Platform.OS === "android" ? (
        <AppBar
          title="助手"
          subtitle={
            environments.length > 1 && activeEnvironment ? activeEnvironment.label : undefined
          }
          actions={listBarActions}
          hideBottomBorder
        />
      ) : null}

      <View
        className="flex-1"
        style={{
          paddingTop: showIosWorkspaceBar ? barOverlap : 0,
        }}
      >
        {showIosWorkspaceBar ? (
          <View className="flex-row items-center justify-between px-4 pb-1 pt-2">
            <AppText
              textRole="body"
              className="font-t3-bold text-xl tracking-tight text-foreground"
            >
              助手
            </AppText>
            <View className="flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={searchOpen ? "关闭搜索" : "搜索助手或交办任务"}
                onPress={toggleSearch}
                className={cn(
                  "h-9 w-9 items-center justify-center rounded-full active:opacity-70",
                  searchOpen ? "bg-subtle-strong" : "bg-subtle",
                )}
              >
                <SymbolView
                  name={searchOpen ? "xmark" : "magnifyingglass"}
                  size={16}
                  tintColorClassName="accent-foreground"
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="添置专长助手"
                onPress={() => setPresetPickerOpen(true)}
                className="h-9 w-9 items-center justify-center rounded-full bg-subtle active:opacity-70"
              >
                <SymbolView name="plus" size={17} tintColorClassName="accent-foreground" />
              </Pressable>
            </View>
          </View>
        ) : null}

        {environments.length > 1 ? (
          <View className="pb-1 pt-1">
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
          localVisitsByKey={localVisitsByKey}
          appearance={themeAppearance}
          showSearch={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          creatingPreset={creatingPreset}
          header={butlerHero}
          excludeButler
          cardStyle={surfaceStyles.cardStyle}
          inputStyle={surfaceStyles.inputStyle}
          bottomPadding={bottomPadding}
          onOpenPresets={() => setPresetPickerOpen(true)}
          onOpenAssistant={handleOpenAssistant}
          onCreateAssistant={(payload) => void handleCreateAssistant(payload)}
          onOpenDelegatedTask={handleOpenDelegatedTask}
        />
      </View>

      <Modal
        visible={presetPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPresetPickerOpen(false)}
      >
        <View className="flex-1 justify-end bg-black/45">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭专长助手菜单"
            onPress={() => setPresetPickerOpen(false)}
            className="flex-1"
          />
          <View
            className="max-h-[76%] rounded-t-3xl border-t border-border-subtle bg-sheet px-4 pt-4"
            style={{ paddingBottom: Math.max(insets.bottom + 16, 24) }}
          >
            <View className="mb-3 flex-row items-center justify-between px-1">
              <AppText textRole="body" className="font-t3-semibold text-base text-foreground">
                添置专长助手
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭"
                onPress={() => setPresetPickerOpen(false)}
                hitSlop={8}
                className="h-8 w-8 items-center justify-center rounded-full bg-subtle active:opacity-70"
              >
                <SymbolView name="xmark" size={14} tintColorClassName="accent-foreground" />
              </Pressable>
            </View>

            {hubSnapshot.presets.length === 0 ? (
              <View className="items-center py-8">
                <AppText textRole="footnote" className="text-foreground-muted">
                  内置专长助手均已添置完毕
                </AppText>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false}>
                <View className="gap-1">
                  {hubSnapshot.presets.map((card) => {
                    const isCreating = creatingPreset === card.preset;
                    return (
                      <Pressable
                        key={card.key}
                        accessibilityRole="button"
                        accessibilityLabel={`新建并打开${card.name}`}
                        disabled={creatingPreset !== null}
                        onPress={() =>
                          void handleCreateAssistant({
                            preset: card.preset,
                            name: card.name,
                            profile: card.profile,
                          })
                        }
                        className={cn(
                          "flex-row items-center gap-3 rounded-2xl px-3 py-3 active:bg-subtle",
                          creatingPreset !== null && !isCreating && "opacity-55",
                        )}
                      >
                        <AssistantAvatarSvg
                          preset={card.preset}
                          appearance={themeAppearance}
                          size={38}
                          hideStatusDot
                        />
                        <View className="min-w-0 flex-1 gap-0.5">
                          <AppText
                            textRole="body"
                            numberOfLines={1}
                            className="font-t3-medium text-sm text-foreground"
                          >
                            {card.name}
                          </AppText>
                          <AppText
                            textRole="caption"
                            numberOfLines={1}
                            className="text-foreground-muted"
                          >
                            {card.role}
                          </AppText>
                        </View>
                        {isCreating ? (
                          <AppActivityIndicator colorClassName="accent-primary" />
                        ) : (
                          <SymbolView name="plus" size={15} tintColorClassName="accent-primary" />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}
