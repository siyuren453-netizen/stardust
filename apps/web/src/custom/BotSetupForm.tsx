import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { BotAvatar, BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import {
  AssistantProfileForm,
  useAssistantModels,
  type AssistantDraft,
} from "./AssistantSettingsDialog";
import { botHomeClient } from "./botHomeClient";
import { useCreateBotThread } from "./botConversations";
import { useAssistantText } from "./i18n/assistantText";
import { buildThreadRouteParams } from "../threadRoutes";
import { toastManager } from "../components/ui/toast";

export function BotSetupForm({
  environmentId,
  name,
  role,
  avatar,
  onClose,
  initialize,
}: {
  environmentId: EnvironmentId;
  name: string;
  role: string;
  avatar?: BotAvatar | undefined;
  onClose: () => void;
  initialize: (ref: ScopedThreadRef, draft: AssistantDraft) => Promise<BotHomeSnapshot>;
}) {
  const t = useAssistantText();
  const navigate = useNavigate();
  const create = useCreateBotThread();
  const { defaultModel, runtimeMode } = useAssistantModels(environmentId);
  const thread = useRef<ScopedThreadRef | null>(null);
  const [failed, setFailed] = useState(false);
  if (!defaultModel) return <p className="p-4 text-sm">{t("No available model")}</p>;
  return (
    <>
      {failed && (
        <p role="alert" className="px-4 text-sm text-destructive">
          {t("Could not initialize Bot Home")}
        </p>
      )}
      <AssistantProfileForm
        environmentId={environmentId}
        initial={{
          name,
          profile: { kind: "assistant", role, instructions: "" },
          model: defaultModel.selection,
          ...(avatar === undefined ? {} : { avatar }),
        }}
        pickMascot
        canSave
        onClose={onClose}
        onSave={async (draft) => {
          const ref = thread.current ?? (await create(environmentId, draft, runtimeMode));
          if (!ref) return;
          thread.current = ref;
          try {
            await initialize(ref, draft);
          } catch {
            setFailed(true);
            toastManager.add({ type: "error", title: t("Could not initialize Bot Home") });
            return;
          }
          onClose();
          void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
        }}
      />
    </>
  );
}

export async function saveTemplateBot(
  ref: ScopedThreadRef,
  draft: AssistantDraft,
  templateId: string,
) {
  const client = botHomeClient(ref.environmentId);
  const current = await client.byThread(ref.threadId);
  return client.save(current?.id ?? ref.threadId, {
    name: draft.name,
    threadId: ref.threadId,
    templateId,
    ...(draft.avatar === undefined ? {} : { avatar: draft.avatar }),
  });
}
