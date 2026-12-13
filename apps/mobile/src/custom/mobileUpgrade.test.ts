import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { beforeEach, describe, expect, it, vi } from "@effect/vitest";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { MessageId, RunId, ThreadId } from "@t3tools/contracts";

import type { ThreadFeedEntry } from "../lib/threadActivity";
import { DEFAULT_MOBILE_THEME_ID, getMobileThemeVariables } from "../lib/mobileTheme";
import {
  MOBILE_CONTEXT_DANGER_THRESHOLD,
  MOBILE_CONTEXT_WARNING_THRESHOLD,
  computeMobileContextLiquidState,
  deriveMobileContextLiquidState,
  formatCompactTokenCount,
  getMobileContextPalette,
  resolveMobileContextLevel,
} from "./contextLiquid";
import {
  cleanOutlineSummaryText,
  extractConversationOutlineItems,
  filterConversationOutline,
  formatOutlineTimeLabel,
} from "./conversationOutline";
import {
  DEFAULT_MOBILE_QUICK_PROMPTS,
  __resetQuickPromptsForTests,
  addMobileQuickPrompt,
  appendQuickPromptToDraft,
  configureQuickPromptsStorage,
  getMobileQuickPromptsSnapshot,
  hydrateMobileQuickPrompts,
  parseQuickPromptsJson,
  removeMobileQuickPrompt,
  resetMobileQuickPrompts,
} from "./quickPrompts";
import {
  MOBILE_SWARM_BOARDS_PATH,
  boardMatchesThread,
  fetchMobileSwarmBoards,
  formatSwarmMemberPhaseLabel,
  selectRelevantSwarmBoard,
  type MobileSwarmBoardSummary,
} from "./threadSwarm";

function makeMessageEntry(input: {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
  readonly attachments?: ReadonlyArray<{
    readonly type: "image";
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
  }>;
}): ThreadFeedEntry {
  return {
    type: "message",
    id: input.id,
    createdAt: input.createdAt,
    message: {
      id: MessageId.make(input.id),
      role: input.role,
      text: input.text,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
      streaming: false,
      runId: RunId.make("run-1"),
      visibility: "local",
      sourceThreadId: ThreadId.make("thread-1"),
      attachments: input.attachments ?? [],
    },
  };
}

describe("mobile quick prompts", () => {
  beforeEach(() => {
    __resetQuickPromptsForTests();
  });

  it("provides 6 built-in Chinese quick prompts and supports add, remove, reset, and persistence", async () => {
    expect(DEFAULT_MOBILE_QUICK_PROMPTS).toHaveLength(6);
    for (const item of DEFAULT_MOBILE_QUICK_PROMPTS) {
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.content.length).toBeGreaterThan(0);
      expect(item.tag.length).toBeGreaterThan(0);
    }

    let persistedRaw: string | null = null;
    configureQuickPromptsStorage({
      read: () => persistedRaw,
      write: (serialized) => {
        persistedRaw = serialized;
      },
    });

    expect(addMobileQuickPrompt({ title: "  ", content: "正文" })).toBeNull();
    expect(addMobileQuickPrompt({ title: "标题", content: "  " })).toBeNull();

    const added = addMobileQuickPrompt({
      title: "检查移动端安全区",
      tag: "界面",
      content: "核对顶部灵动岛和底部横条安全区。",
    });
    expect(added).not.toBeNull();
    expect(getMobileQuickPromptsSnapshot()[0]?.title).toBe("检查移动端安全区");
    expect(getMobileQuickPromptsSnapshot()).toHaveLength(7);

    await Promise.resolve();
    expect(persistedRaw).not.toBeNull();
    const parsed = parseQuickPromptsJson(persistedRaw);
    expect(parsed).toHaveLength(7);

    expect(removeMobileQuickPrompt(added!.id)).toBe(true);
    expect(removeMobileQuickPrompt("not-found")).toBe(false);
    expect(getMobileQuickPromptsSnapshot()).toHaveLength(6);

    const savedSnapshot = persistedRaw;
    __resetQuickPromptsForTests();
    configureQuickPromptsStorage({
      read: () => savedSnapshot,
      write: () => undefined,
    });
    const hydrated = await hydrateMobileQuickPrompts();
    expect(hydrated).toHaveLength(6);

    resetMobileQuickPrompts();
    expect(getMobileQuickPromptsSnapshot()).toEqual(DEFAULT_MOBILE_QUICK_PROMPTS);
  });

  it("appends quick prompt content cleanly to empty or existing drafts", () => {
    expect(appendQuickPromptToDraft("", "请先定位根因")).toBe("请先定位根因");
    expect(appendQuickPromptToDraft("已有上下文   ", "再帮我写测试")).toBe(
      "已有上下文\n\n再帮我写测试",
    );
    expect(appendQuickPromptToDraft("保留原文", "   ")).toBe("保留原文");
  });
});

describe("mobile conversation outline", () => {
  it("extracts user turns, strips markdown and skips /compact commands", () => {
    const now = Date.parse("2026-11-29T10:30:00.000Z");
    const feed: ReadonlyArray<ThreadFeedEntry> = [
      makeMessageEntry({
        id: "m-1",
        role: "user",
        text: "## 排查 **登录** 问题\n请查看 [auth.ts](src/auth.ts)",
        createdAt: "2026-11-29T10:05:00.000Z",
      }),
      makeMessageEntry({
        id: "m-2",
        role: "assistant",
        text: "好的，我先排查一下。",
        createdAt: "2026-11-29T10:06:00.000Z",
      }),
      makeMessageEntry({
        id: "m-3",
        role: "user",
        text: "/compact",
        createdAt: "2026-11-29T10:07:00.000Z",
      }),
      makeMessageEntry({
        id: "m-4",
        role: "user",
        text: "",
        createdAt: "2026-11-29T10:12:00.000Z",
        attachments: [
          {
            type: "image",
            id: "att-1",
            name: "screen.png",
            mimeType: "image/png",
            sizeBytes: 1200,
          },
        ],
      }),
    ];

    const items = extractConversationOutlineItems(feed, now);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      index: 1,
      messageId: MessageId.make("m-1"),
      summary: "排查 登录 问题 请查看 auth.ts",
      attachmentCount: 0,
    });
    expect(items[0]?.timeLabel).toBe(formatOutlineTimeLabel("2026-11-29T10:05:00.000Z", now));
    expect(items[1]).toMatchObject({
      index: 2,
      messageId: MessageId.make("m-4"),
      summary: "[附件消息]",
      attachmentCount: 1,
    });

    expect(filterConversationOutline(items, "#2")).toHaveLength(1);
    expect(filterConversationOutline(items, "auth.ts")[0]?.messageId).toBe(MessageId.make("m-1"));
    expect(cleanOutlineSummaryText("a".repeat(120)).endsWith("…")).toBe(true);
  });
});

describe("mobile context liquid pill logic", () => {
  it("maps thresholds (<60% teal, 60%-80% amber, >=80% coral) and hides when no data exists", () => {
    expect(MOBILE_CONTEXT_WARNING_THRESHOLD).toBe(60);
    expect(MOBILE_CONTEXT_DANGER_THRESHOLD).toBe(80);
    expect(resolveMobileContextLevel(null)).toBe("normal");
    expect(resolveMobileContextLevel(59.9)).toBe("normal");
    expect(resolveMobileContextLevel(60)).toBe("warning");
    expect(resolveMobileContextLevel(79.9)).toBe("warning");
    expect(resolveMobileContextLevel(80)).toBe("danger");
    expect(resolveMobileContextLevel(96)).toBe("danger");

    const lightTheme = getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, "light");
    const darkTheme = getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, "dark");
    expect(getMobileContextPalette("normal", "light").accent).toBe(lightTheme["--color-primary"]);
    expect(getMobileContextPalette("warning", "light").accent).toBe(
      lightTheme["--color-warning-foreground"],
    );
    expect(getMobileContextPalette("danger", "light").accent).toBe(
      lightTheme["--color-danger-foreground"],
    );
    expect(getMobileContextPalette("normal", "dark").accent).toBe(darkTheme["--color-primary"]);
    expect(getMobileContextPalette("danger", "dark").accent).toBe(
      darkTheme["--color-danger-foreground"],
    );
    expect(
      getMobileContextPalette("normal", "dark", {
        "--color-primary": "#12AB89",
        "--color-primary-text": "#A6F4DF",
        "--color-card": "#101816",
      }),
    ).toMatchObject({
      accent: "#12AB89",
      text: "#A6F4DF",
      background: "#101816",
    });

    const empty = computeMobileContextLiquidState(null);
    expect(empty.hasData).toBe(false);
    expect(empty.compactLabel).toBe("");

    const warningState = computeMobileContextLiquidState({
      usedTokens: 130_000,
      totalProcessedTokens: null,
      maxTokens: 200_000,
      remainingTokens: 70_000,
      usedPercentage: 65,
      remainingPercentage: 35,
      inputTokens: 100_000,
      cachedInputTokens: 60_000,
      outputTokens: 30_000,
      reasoningOutputTokens: null,
      lastUsedTokens: null,
      lastInputTokens: null,
      lastCachedInputTokens: null,
      lastOutputTokens: null,
      lastReasoningOutputTokens: null,
      toolUses: null,
      durationMs: null,
      compactsAutomatically: true,
      autoCompactThreshold: 170_000,
      cost: null,
      updatedAt: "2026-11-29T10:00:00.000Z",
    });
    expect(warningState.hasData).toBe(true);
    expect(warningState.displayPercent).toBe(65);
    expect(warningState.compactLabel).toBe("65%");
    expect(warningState.level).toBe("warning");
    expect(warningState.cacheHitPercent).toBe(60);
    expect(warningState.remainingTokens).toBe(70_000);
    expect(formatCompactTokenCount(130_000)).toBe("130K");
    expect(formatCompactTokenCount(1_500_000)).toBe("1.5M");
  });

  it("derives context usage from a thread projection snapshot", () => {
    const projection = {
      thread: {
        id: ThreadId.make("thread-ctx"),
        activeProviderThreadId: "pt-1",
        forkedFrom: null,
        modelSelection: { instanceId: "inst-1", model: "claude-opus-4" },
      },
      contextTransfers: [],
      providerThreads: [
        { id: "pt-1", contextUsage: null, updatedAt: Date.parse("2026-11-29T10:15:00.000Z") },
      ],
      providerTurns: [
        {
          providerThreadId: "pt-1",
          tokenUsage: {
            usedTokens: 168_000,
            maxTokens: 200_000,
            inputTokens: 150_000,
            cachedInputTokens: 90_000,
            outputTokens: 18_000,
            updatedAt: "2026-11-29T10:15:00.000Z",
          },
        },
      ],
      visibleTurnItems: [],
    } as unknown as ThreadStructure;

    const derived = deriveMobileContextLiquidState(projection);
    expect(derived.hasData).toBe(true);
    expect(derived.displayPercent).toBe(84);
    expect(derived.level).toBe("danger");
    expect(derived.compactLabel).toBe("84%");
  });
});

describe("mobile Swarm board client & selector", () => {
  it("fetches /api/custom/swarm-boards with auth headers and selects the matching or active Swarm", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          scannedAt: "2026-11-29T10:20:00.000Z",
          boards: [
            {
              swarmId: "swarm-1",
              conversationId: "thread-main",
              title: "微光手机端全方面升级",
              backend: "native",
              updatedAt: "2026-11-29T10:19:50.000Z",
              goal: { title: "完成升级", line: "雨窗气泡与快捷工具" },
              members: [
                {
                  name: "chat-dev",
                  conversationId: "thread-worker-1",
                  role: "worker",
                  model: "gemini-pro-orchestrator-neon",
                  phase: "working",
                  desiredState: "running",
                  killed: false,
                  lastReadSeq: 14,
                },
                {
                  name: "verifier",
                  conversationId: null,
                  role: "worker",
                  model: "gpt-6.2-sol",
                  phase: "waiting",
                  desiredState: "running",
                  killed: false,
                  lastReadSeq: 11,
                },
              ],
              messages: [
                {
                  seq: 14,
                  agent: "coordinator",
                  text: "补充实时 Swarm 胶囊",
                  time: "17:24:34",
                  kind: "post",
                },
              ],
              counts: {
                totalMembers: 2,
                activeMembers: 2,
                runningMembers: 1,
                waitingMembers: 1,
                killedMembers: 0,
                messageCount: 1,
                lastSeq: 14,
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const result = await fetchMobileSwarmBoards({
      connection: { httpBaseUrl: "https://desktop.local/", bearerToken: "tok-1" },
      fetchImpl: fetchMock,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(fetchMock).toHaveBeenCalledOnce();
    const [requestUrl, requestInit] = fetchMock.mock.calls[0]!;
    expect(String(requestUrl)).toContain(MOBILE_SWARM_BOARDS_PATH);
    expect((requestInit?.headers as Record<string, string> | undefined)?.Authorization).toBe(
      "Bearer tok-1",
    );

    expect(result.boards).toHaveLength(1);
    const board = result.boards[0]!;
    expect(boardMatchesThread(board, "thread-worker-1")).toBe(true);
    expect(selectRelevantSwarmBoard(result.boards, "thread-other")?.swarmId).toBe("swarm-1");
    expect(formatSwarmMemberPhaseLabel(board.members[0]!)).toEqual({
      label: "运行中",
      tone: "running",
    });
    expect(formatSwarmMemberPhaseLabel(board.members[1]!)).toEqual({
      label: "待命",
      tone: "waiting",
    });

    const deadBoard: MobileSwarmBoardSummary = {
      ...board,
      counts: { ...board.counts, activeMembers: 0, runningMembers: 0, killedMembers: 2 },
    };
    expect(selectRelevantSwarmBoard([deadBoard], "unrelated")).toBeNull();
  });
});

describe("mobile rainy-window bubbles, localization & one-tap photo attachment guards", () => {
  const mobileSrcRoot = NodePath.resolve(import.meta.dirname, "..");

  function readFeedSource() {
    const root = NodePath.join(mobileSrcRoot, "features/threads");
    return [
      "ThreadFeed.tsx",
      "feed/types.ts",
      "feed/UserMessageRow.tsx",
      "feed/FeedRowRenderers.tsx",
      "feed/MessageActionButtons.tsx",
      "feed/AssistantMarkdownContent.tsx",
    ]
      .map((name) => NodeFS.readFileSync(NodePath.join(root, name), "utf8"))
      .join("\n");
  }

  it("keeps themed user bubbles and clean frameless assistant prose in ThreadFeed", () => {
    const feedSource = readFeedSource();
    expect(feedSource).toContain('userBackground: "#E6EDF6"');
    expect(feedSource).toContain('userBackground: "#1E283A"');
    expect(feedSource).toContain("borderBottomRightRadius: 6");
    expect(feedSource).not.toContain("assistantBackground:");
    expect(feedSource).not.toContain("#0F1A2C");
    expect(feedSource).toContain(
      "MarkdownImageAvailableWidthContext value={props.assistantMarkdownContentWidth}",
    );
  });

  it("localizes No project in ThreadRouteScreen & ThreadHeader and opens the quick photo attachment sheet from a single plus trigger", () => {
    const headerSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadHeader.tsx"),
      "utf8",
    );
    const routeSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadRouteScreen.tsx"),
      "utf8",
    );
    const attachmentSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ComposerAttachmentButton.tsx"),
      "utf8",
    );
    const sheetSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ComposerAttachmentSheet.tsx"),
      "utf8",
    );

    expect(headerSource).toContain('segment === "No project" ? gt("No project") : segment');
    expect(routeSource).toContain('selectedThreadProject?.title === "No project"');
    expect(routeSource).toContain('gt("No project")');
    expect(attachmentSource).not.toContain("<Menu");
    expect(attachmentSource).toContain('name="plus"');
    expect(attachmentSource).toContain("<ComposerAttachmentSheet");
    expect(sheetSource).toContain('name="camera"');
    expect(sheetSource).toContain('name="paperclip"');
    expect(sheetSource).toContain('name="play.circle"');
    expect(sheetSource).toContain("props.onPickMedia");
    expect(sheetSource).toContain("props.onPickFiles");
    expect(sheetSource).toContain("props.onPickVideos");
  });

  it("keeps rainy-window background, single-row draft controls, centered non-compose tab dock, and clean narrow usage segments", () => {
    const detailSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadDetailScreen.tsx"),
      "utf8",
    );
    const draftSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/NewTaskDraftScreen.tsx"),
      "utf8",
    );
    const tabDockSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/layout/workspace/WorkspaceTabDock.ios.tsx"),
      "utf8",
    );
    const usagePooledSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/usage/UsageLimitsPooled.tsx"),
      "utf8",
    );
    const threadComposerSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadComposer.tsx"),
      "utf8",
    );
    const composerSurfaceSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "components/ComposerSurface.tsx"),
      "utf8",
    );

    expect(detailSource).toContain("{props.draftMode || showContent ? (");
    expect(detailSource).toContain("inlineTrailingAccessory={");
    expect(detailSource).toContain("inlineComposer");
    expect(draftSource).toContain(
      'const headingFirstLine = headingBreak < 0 ? "" : headingBefore.slice(0, headingBreak);',
    );
    expect(draftSource).toContain(
      "const headingLead = headingBreak < 0 ? headingBefore : headingBefore.slice(headingBreak + 1);",
    );
    expect(draftSource).toContain('icon="bolt.circle"');
    expect(tabDockSource).not.toContain("12 + (onCompose ? 0 : 64)");
    expect(tabDockSource).toContain("{ left: 0, right: 0 }");
    expect(usagePooledSource).toContain("buildCodexUnifiedQuotaCard");
    expect(usagePooledSource).toContain("buildLimitPoolUnifiedQuotaCard");
    expect(usagePooledSource).not.toContain("function PoolWindowCard");
    expect(threadComposerSource).not.toContain("themeColorWithAlpha(composerPanel");
    expect(composerSurfaceSource).toContain("Math.max(bottomSafeArea, COMPOSER_BOTTOM_GUTTER)");
  });

  it("guards single-attribution per run, top overlay clearance, Live Activity project title, and quota pill single-line width", () => {
    const detailSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadDetailScreen.tsx"),
      "utf8",
    );
    const feedSource = readFeedSource();
    const composerSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadComposer.tsx"),
      "utf8",
    );
    const quotaPillSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "custom/ThreadQuotaPill.tsx"),
      "utf8",
    );

    expect(detailSource).toContain("buildThreadRunAttributionMap");
    expect(detailSource).toContain("topOverlayInset={topOverlayInset}");
    expect(feedSource).toContain("resolveFirstAssistantMessageIdsByRun");
    expect(feedSource).toContain("props.firstAssistantMessageIds.has(message.id)");
    expect(feedSource).toContain(
      "{topContentInset > 0 ? <View style={{ height: topContentInset }} /> : null}",
    );
    expect(feedSource).toContain("iconUrl={identity.iconUrl}");
    expect(composerSource).toContain(
      'projectTitle: project?.title.trim() || props.environmentLabel || gt("Glimmer")',
    );
    expect(quotaPillSource).toContain("min-w-10 shrink-0");
    expect(quotaPillSource).not.toContain('className="w-10 text-right');
  });

  it("guards on-demand conversation outline computation and streaming markdown stable-prefix caching", () => {
    const detailSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadDetailScreen.tsx"),
      "utf8",
    );
    const feedSource = readFeedSource();

    expect(detailSource).toContain(
      "outlineOpen && !props.draftMode ? extractConversationOutlineItems(selectedThreadFeed) : []",
    );
    expect(feedSource).toContain("streaming={message.streaming}");
    expect(feedSource).toContain("splitStreamingMarkdownWithCache");
  });

  it("guards frameless thinking fold, assistant footer actions, mini SVG context ring, single composer action slot, and phone-local banner suppression", () => {
    const detailSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadDetailScreen.tsx"),
      "utf8",
    );
    const feedSource = readFeedSource();
    const composerSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "features/threads/ThreadComposer.tsx"),
      "utf8",
    );
    const contextPillSource = NodeFS.readFileSync(
      NodePath.join(mobileSrcRoot, "custom/ContextUsagePill.tsx"),
      "utf8",
    );

    expect(feedSource).not.toContain("#E7E7EE");
    expect(feedSource).not.toContain("#0A84FF");
    expect(feedSource).toContain("AssistantShareButton");
    expect(feedSource).toContain("AssistantRetryButton");
    expect(feedSource).toContain("Share.share({ message: props.text })");
    expect(feedSource).toContain("props.runMetricsByRunId.get(message.runId)");

    expect(detailSource).toContain("PHONE_LOCAL_ENV_ID");
    expect(detailSource).toContain("const isPhoneLocalSession");
    expect(detailSource).toContain("handleFeedInteractiveTouch");
    expect(detailSource).toContain("onInteractiveTouch={handleFeedInteractiveTouch}");
    expect(detailSource).not.toContain("railCardStyle");

    expect(composerSource).toContain("dictation={");
    expect(composerSource).toContain("key={trailingActionKey}");

    expect(contextPillSource).toContain("MiniContextRing");
    expect(contextPillSource).toContain("react-native-svg");
    expect(contextPillSource).toContain("percent >= 92");
    expect(contextPillSource).toContain("percent >= 80");
  });
});
