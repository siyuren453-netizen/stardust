import { describe, expect, it } from "vite-plus/test";
import sideThreadPaneSource from "../components/chat/SideThreadPane.tsx?raw";
import workflowThreadPaneSource from "../components/workflows/WorkflowThreadPane.tsx?raw";
import assistantConversationSource from "./AssistantConversation.tsx?raw";
import splitPaneCardSource from "./SplitPaneCard.tsx?raw";

const EMBEDDED_CHAT_HOSTS = [
  ["custom/AssistantConversation.tsx", assistantConversationSource],
  ["custom/SplitPaneCard.tsx", splitPaneCardSource],
  ["components/chat/SideThreadPane.tsx", sideThreadPaneSource],
  ["components/workflows/WorkflowThreadPane.tsx", workflowThreadPaneSource],
] as const;

describe("embedded chat ComposerHandleContext isolation", () => {
  it.each(EMBEDDED_CHAT_HOSTS)(
    "%s wraps embedded ChatView/ThreadRouteView in an isolated ComposerHandleContext",
    (relativePath, source) => {
      expect(
        source,
        `${relativePath} must wrap its embedded ChatView/ThreadRouteView in <ComposerHandleContext value={null | paneRef}> so keep-alive or split panes never overwrite the primary chat's composer handle and hijack citations/replies.`,
      ).toMatch(/<ComposerHandleContext\s+value=\{/);
    },
  );
});
