import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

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
