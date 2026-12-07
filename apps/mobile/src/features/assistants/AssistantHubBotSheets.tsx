import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useRef } from "react";
import type { BotHomeClient } from "../../custom/botHomeClient";
import { uuidv4 } from "../../lib/uuid";
import type { useServerConfigs } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { scheduledTaskDefaultModel } from "../settings/scheduledTaskDraft";
import { MobileBotImportSheet } from "./MobileBotImportSheet";
import { MobileBotTemplatesSheet } from "./MobileBotTemplatesSheet";
import { initializeMobileBot, type MobileBotProvisionRequest } from "./mobileBotProvisioning";

export function AssistantHubBotSheets({
  sheet,
  botClient,
  activeEnvironmentId,
  botWriteDenied,
  serverConfigs,
  threads,
  openFullThread,
  onClose,
}: {
  sheet: "templates" | "import" | null;
  botClient: BotHomeClient | null;
  activeEnvironmentId: EnvironmentId | null;
  botWriteDenied: boolean;
  serverConfigs: ReturnType<typeof useServerConfigs>;
  threads: readonly EnvironmentThreadShell[];
  openFullThread: (environmentId: EnvironmentId, threadId: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const chinese = useLocale().startsWith("zh");
  const pendingBot = useRef<{ key: string; id: ThreadId } | null>(null);
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });
  const provisionBot = async (request: MobileBotProvisionRequest) => {
    if (!botClient || !activeEnvironmentId || botWriteDenied) {
      throw new Error(gt("Connect to a Glimmer host first."));
    }
    const source = request.kind === "template" ? request.template.id : request.preview.sourcePath;
    const key = JSON.stringify([activeEnvironmentId, request.kind, source, request.name]);
    const threadId =
      pendingBot.current?.key === key ? pendingBot.current.id : ThreadId.make(uuidv4());
    if (
      !threads.some((entry) => entry.environmentId === activeEnvironmentId && entry.id === threadId)
    ) {
      const scratch = await openScratch({ environmentId: activeEnvironmentId, input: {} });
      if (scratch._tag === "Failure")
        throw new Error(gt("Could not prepare the workspace. Try again in a moment."));
      const config = serverConfigs.get(activeEnvironmentId) ?? null;
      const modelSelection = scheduledTaskDefaultModel(config, scratch.value);
      if (!modelSelection)
        throw new Error(gt("No models are available on this host. Check providers in Settings."));
      pendingBot.current = { key, id: threadId };
      await initializeMobileBot(botClient, threadId, request);
      const result = await createThread({
        environmentId: activeEnvironmentId,
        input: {
          creationSource: "mobile",
          threadId,
          projectId: scratch.value.id,
          title: request.name,
          assistantProfile: {
            kind: "assistant",
            role:
              request.kind === "template"
                ? chinese
                  ? request.template.nameZh
                  : request.template.name
                : gt("Imported Bot"),
            instructions: "",
            allowDelegation: true,
          },
          modelSelection,
          runtimeMode: config?.settings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
        },
      });
      if (result._tag === "Failure") throw new Error(gt("Could not create the assistant"));
    }
    pendingBot.current = null;
    onClose();
    openFullThread(activeEnvironmentId, threadId);
  };

  if (sheet === "templates") {
    return (
      <MobileBotTemplatesSheet
        onClose={onClose}
        onCreate={(template, name) => provisionBot({ kind: "template", template, name })}
      />
    );
  }
  if (sheet === "import" && botClient) {
    return (
      <MobileBotImportSheet
        botApi={botClient}
        onClose={onClose}
        onImport={(preview, name) => provisionBot({ kind: "import", preview, name })}
      />
    );
  }
  return null;
}
