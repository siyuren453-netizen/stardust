import { MessageId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { discussionRelayTargets, mentionedDiscussionMembers } from "./discussion-mentions";

const member = (name: string, muted = false) => ({
  assistantId: ThreadId.make(name),
  threadId: ThreadId.make("thread-" + name),
  name,
  muted,
});

it("resolves exact mentions including names with spaces and ignores quoted, fenced, and inline code", () => {
  const a = member("Build");
  const b = member("Build Lead");
  const reviewer = member("测试");
  const note = [
    "@Build Lead and @测试",
    "",
    "``foo ` @Build ``",
    "~~~ts",
    "@Build",
    "~~~",
    "> ````",
    "> @Build",
    "> ````",
    "- ```js",
    "  @Build",
    "  ```",
    "    @Build",
    "name@Build",
    "@Builder",
    "\\@Build",
  ].join("\n");
  expect(mentionedDiscussionMembers(note, [a, b, reviewer])).toEqual([b, reviewer]);
  expect(mentionedDiscussionMembers("@build review", [a, b, reviewer])).toEqual([a]);
});

it("relays only to active members that have not already answered in the round", () => {
  const a = member("Planner");
  const b = member("Reviewer");
  const c = member("Builder", true);
  const sent = [{ memberId: a.assistantId, messageId: MessageId.make("earlier") }];
  expect(discussionRelayTargets("@Builder @Planner @Reviewer", [a, b, c], sent)).toEqual([b]);
});
