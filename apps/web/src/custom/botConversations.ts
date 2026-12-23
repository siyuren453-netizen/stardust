import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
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
import { useClientSettings } from "../hooks/useSettings";
import { useThreadActions } from "../hooks/useThreadActions";
import { displayThreadTitle } from "../i18n";
import { m } from "../i18n/messages";
import { newThreadId } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { readEnvironmentThreadRefs, readThreadShell } from "../state/entities";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { threadEnvironment } from "../state/threads";
import { buildThreadRouteParams } from "../threadRoutes";
import { botHomeClient } from "./botHomeClient";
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

async function confirmDestructiveAction(message: string): Promise<boolean> {
  const api = readLocalApi();
  if (api) {
    const result = await settlePromise(() =>
      api.dialogs.confirm(message, { variant: "destructive" }),
    );
    return result._tag === "Success" && result.value;
  }
  return typeof window !== "undefined" && typeof window.confirm === "function"
    ? window.confirm(message)
    : true;
}

export function useDeleteBotConversation() {
  const t = useAssistantText();
  const { deleteThread } = useThreadActions();
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const [deletingId, setDeletingId] = useState<ThreadId | null>(null);
  const pending = useRef(false);

  const deleteConversation = async (
    thread: EnvironmentThreadShell,
    options?: {
      readonly assistant?: EnvironmentThreadShell | null | undefined;
      readonly history?: readonly EnvironmentThreadShell[] | undefined;
      readonly onDeleted?: ((fallback: EnvironmentThreadShell | null) => void) | undefined;
    },
  ): Promise<boolean> => {
    if (pending.current) return false;
    if (options?.assistant && thread.id === options.assistant.id) return false;
    if (confirmThreadDelete) {
      const title = displayThreadTitle(thread.title);
      const confirmed = await confirmDestructiveAction(
        [
          t("Delete conversation {title}?", { title }),
          t(
            "This permanently deletes this conversation. Other conversations and the assistant are kept.",
          ),
        ].join("\n"),
      );
      if (!confirmed) return false;
    }
    pending.current = true;
    setDeletingId(thread.id);
    const fallback =
      options?.history?.find((entry) => entry.id !== thread.id && entry.deletedAt == null) ??
      (options?.assistant && options.assistant.id !== thread.id ? options.assistant : null);
    const result = await deleteThread(scopeThreadRef(thread.environmentId, thread.id));
    pending.current = false;
    setDeletingId((current) => (current === thread.id ? null : current));
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: t("Could not delete conversation"),
          description: thrownErrorMessage(error, m),
        });
      }
      return false;
    }
    options?.onDeleted?.(fallback);
    return true;
  };

  return { deletingId, deleteConversation };
}

export function useDeleteBot() {
  const t = useAssistantText();
  const { deleteThread } = useThreadActions();
  const [deletingId, setDeletingId] = useState<ThreadId | null>(null);
  const pending = useRef(false);

  const deleteBot = async (
    assistant: EnvironmentThreadShell,
    options?: {
      readonly history?: readonly EnvironmentThreadShell[] | undefined;
      readonly botHomeId?: string | undefined;
      readonly onDeleted?: (() => void) | undefined;
    },
  ): Promise<boolean> => {
    if (pending.current) return false;
    const isButler = assistant.assistantProfile?.kind === "butler";
    const confirmed = await confirmDestructiveAction(
      [
        isButler
          ? t("Delete butler {name}?", { name: assistant.title })
          : t("Delete assistant {name}?", { name: assistant.title }),
        t("This permanently deletes the assistant and all of its conversations."),
      ].join("\n"),
    );
    if (!confirmed) return false;
    pending.current = true;
    setDeletingId(assistant.id);
    const childIds = new Set<ThreadId>();
    for (const entry of options?.history ?? []) {
      if (entry.id !== assistant.id && entry.deletedAt == null) childIds.add(entry.id);
    }
    for (const ref of readEnvironmentThreadRefs(assistant.environmentId)) {
      const shell = readThreadShell(ref);
      if (
        shell !== null &&
        shell.deletedAt === null &&
        shell.assistantConversationOf === assistant.id &&
        shell.id !== assistant.id &&
        shell.delegatedFrom == null &&
        shell.lineage?.relationshipToParent !== "subagent" &&
        shell.lineage?.sideChat !== true
      ) {
        childIds.add(shell.id);
      }
    }
    const deletedKeys = new Set<string>([
      scopedThreadKey(scopeThreadRef(assistant.environmentId, assistant.id)),
      ...[...childIds].map((id) => scopedThreadKey(scopeThreadRef(assistant.environmentId, id))),
    ]);
    for (const childId of childIds) {
      await deleteThread(scopeThreadRef(assistant.environmentId, childId), {
        deletedThreadKeys: deletedKeys,
      });
    }
    const rootResult = await deleteThread(scopeThreadRef(assistant.environmentId, assistant.id), {
      deletedThreadKeys: deletedKeys,
    });
    pending.current = false;
    setDeletingId((current) => (current === assistant.id ? null : current));
    if (rootResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(rootResult)) {
        const error = squashAtomCommandFailure(rootResult);
        toastManager.add({
          type: "error",
          title: t("Could not delete assistant"),
          description: thrownErrorMessage(error, m),
        });
      }
      return false;
    }
    const client = botHomeClient(assistant.environmentId);
    if (options?.botHomeId) {
      void client.remove(options.botHomeId).catch(() => undefined);
    } else {
      void client
        .byThread(assistant.id)
        .then((home) => (home ? client.remove(home.id) : undefined))
        .catch(() => undefined);
    }
    options?.onDeleted?.();
    return true;
  };

  return { deletingId, deleteBot };
}
