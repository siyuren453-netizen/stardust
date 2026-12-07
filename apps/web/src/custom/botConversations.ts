import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  AssistantProfile,
  EnvironmentId,
  ModelSelection,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import { useRef, useState } from "react";
import { toastManager } from "../components/ui/toast";
import { useScratchProject } from "../hooks/useScratchProject";
import { newThreadId } from "../lib/utils";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { threadEnvironment } from "../state/threads";
import { buildThreadRouteParams } from "../threadRoutes";
import { useAssistantText } from "./i18n/assistantText";

export function botThreadParams(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id));
}

export function useCreateBotThread() {
  const t = useAssistantText();
  const { openScratchProject } = useScratchProject();
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  return async (
    environmentId: EnvironmentId,
    draft: { name: string; profile: AssistantProfile; model: ModelSelection },
    runtimeMode: RuntimeMode,
  ) => {
    const failure = t("Could not create assistant");
    const project = await openScratchProject(environmentId, failure);
    if (!project) return null;
    const threadId = newThreadId();
    const result = await create({
      environmentId,
      input: {
        threadId,
        projectId: project.id,
        title: draft.name,
        assistantProfile: draft.profile,
        modelSelection: draft.model,
        runtimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    if (result._tag === "Success") return scopeThreadRef(environmentId, threadId);
    toastManager.add({ type: "error", title: failure });
    return null;
  };
}

export function useNewBotConversation(
  assistant: EnvironmentThreadShell | null,
  canOperate: boolean,
  onSelect?: (id: ThreadId) => void,
) {
  const t = useAssistantText();
  const navigate = useNavigate();
  const create = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const [creating, setCreating] = useState(false);
  const pending = useRef(false);
  const openNew = async () => {
    if (!assistant || !canOperate || pending.current) return;
    pending.current = true;
    setCreating(true);
    const { environmentId, projectId, title, modelSelection, runtimeMode, interactionMode } =
      assistant;
    const threadId = newThreadId();
    const result = await create({
      environmentId,
      input: {
        threadId,
        projectId,
        title,
        modelSelection,
        runtimeMode,
        interactionMode,
        assistantConversationOf: assistant.id,
        branch: null,
        worktreePath: null,
      },
    });
    pending.current = false;
    setCreating(false);
    if (result._tag === "Success") {
      if (onSelect) onSelect(threadId);
      else
        void navigate({
          to: "/$environmentId/$threadId",
          params: botThreadParams({ environmentId, id: threadId }),
        });
    } else {
      toastManager.add({ type: "error", title: t("Could not start a conversation") });
    }
  };
  return { creating, openNew };
}
