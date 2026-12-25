import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import { findAssistantSearchMatches } from "./assistantConversationSearch";

it("clears the overlaid bar and starts at the end and follows new content with one scroll controller", () => {
  const view = NodeFS.readFileSync(
    new URL("./AssistantConversationView.tsx", import.meta.url),
    "utf8",
  );
  expect(view).toContain('contentInsetAdjustmentBehavior="never"');
  expect(view).toContain("paddingTop: props.topOverlap + 12");
  expect(view).not.toMatch(/flexGrow: 1|maintainScrollAtEnd/);
  expect(view).toContain("initialScrollAtEnd");
  expect(view).toContain("onPress={followLatestMessage}");
  expect(view).toContain("onContentSizeChange={handleContentSizeChange}");
  expect(view).toMatch(/onLayout=\{[\s\S]*?handleLayout\(event\);/);
});

it("exposes quota details from the bar and model settings from the composer", () => {
  const view = NodeFS.readFileSync(
    new URL("./AssistantConversationView.tsx", import.meta.url),
    "utf8",
  );
  const composer = NodeFS.readFileSync(
    new URL("./AssistantConversationComposer.tsx", import.meta.url),
    "utf8",
  );
  expect(view).toMatch(
    /<ConversationTitleButton[\s\S]*?host=\{hostLabel\}[\s\S]*?onOpen=\{openQuota\}/,
  );
  expect(view).toContain("contextDetails={");
  expect(view).not.toContain("headerMetrics.iosSubtitle");
  expect(view).toMatch(/id: "subscription-quota",[\s\S]*?onPress: openQuota/);
  expect(view).toContain("<ThreadQuotaSheet");
  expect(composer).toMatch(
    /<ComposerModelControl[\s\S]*?onSelectModel=[\s\S]*?onPress=\{onOpenModelSettings\}/,
  );
});

it("wires dictation, clipboard paste, Enter submit, upload blocking, diagnostics, fallback banner, and in-conversation search", () => {
  const view = NodeFS.readFileSync(
    new URL("./AssistantConversationView.tsx", import.meta.url),
    "utf8",
  );
  const composer = NodeFS.readFileSync(
    new URL("./AssistantConversationComposer.tsx", import.meta.url),
    "utf8",
  );
  const threadComposer = NodeFS.readFileSync(
    new URL("../threads/ThreadComposer.tsx", import.meta.url),
    "utf8",
  );

  expect(composer).toContain("useVoiceInputController(");
  expect(composer).toContain("<ComposerDictationToolbar");
  expect(composer).toContain("<ComposerDictationStartAction");
  expect(composer).toContain("onPasteImages=");
  expect(composer).toContain("onPasteText=");
  expect(composer).toContain("onSubmit=");
  expect(composer).toContain("attachmentBlockReason");

  expect(view).toContain("<FailureDiagnosticCard");
  expect(view).toContain("<ModelFallbackBanner");
  expect(view).toContain('testID="assistant-conversation-search"');

  expect(threadComposer).toContain("<ComposerDictationStartAction");
  expect(threadComposer).not.toContain("voiceInput.isAvailable && !props.activeThreadBusy");
});

it("matches user, assistant, and sent messages case-insensitively during in-conversation search", () => {
  const bubbles = [
    {
      type: "message",
      id: "m1",
      createdAt: "2026-12-20T00:00:00.000Z",
      message: {
        id: "m1",
        role: "user",
        text: "Check Redis latency",
        attachments: [],
        streaming: false,
        runId: null,
      },
    },
    {
      type: "message",
      id: "m2",
      createdAt: "2026-12-20T00:01:00.000Z",
      message: {
        id: "m2",
        role: "assistant",
        text: "Redis cache hit rate is 98%",
        attachments: [],
        streaming: false,
        runId: null,
      },
    },
    {
      type: "sent-message",
      id: "m3",
      createdAt: "2026-12-20T00:02:00.000Z",
      text: "Also inspect SQLite",
    },
  ];

  expect(findAssistantSearchMatches(bubbles, "redis")).toEqual([0, 1]);
  expect(findAssistantSearchMatches(bubbles, "SQLITE")).toEqual([2]);
  expect(findAssistantSearchMatches(bubbles, "   ")).toEqual([]);
});
