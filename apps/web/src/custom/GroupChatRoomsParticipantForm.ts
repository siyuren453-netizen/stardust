import type { EnvironmentId } from "@t3tools/contracts";
import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ProviderOptionSelection } from "@t3tools/contracts";
import { useState } from "react";
import type { UiLocale } from "~/i18n";

import { toastManager } from "../components/ui/toast";
import {
  readAssistantDetailRolePrompt,
  hydrateParticipantAssistantInstructions,
} from "./groupRoomPageLogic";
import type { ModelCatalogOption } from "./GroupRoomsSidebarList";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import {
  addGroupRoomParticipant,
  GROUP_ROOM_MAX_PARTICIPANTS,
  normalizeParticipantHandle,
  removeGroupRoomParticipant,
  updateGroupRoomParticipant,
  type GroupChatRoom,
  type GroupRoomParticipant,
} from "./orchestratorRooms";

export function useGroupChatRoomsParticipantForm({
  activeRoom,
  modelCatalog,
  locale,
}: {
  readonly activeRoom: GroupChatRoom | null;
  readonly modelCatalog: readonly ModelCatalogOption[];
  readonly locale: UiLocale;
}) {
  const { t } = useOrchestratorRoomsText();
  const [editingParticipantId, setEditingParticipantId] = useState<string | null>(null);
  const [memberName, setMemberName] = useState("");
  const [memberHandle, setMemberHandle] = useState("");
  const [memberModelKey, setMemberModelKey] = useState("");
  const [memberModelOptions, setMemberModelOptions] = useState<
    readonly ProviderOptionSelection[] | undefined
  >(undefined);
  const [memberRolePrompt, setMemberRolePrompt] = useState("");

  const effectiveSelectedModelKey =
    memberModelKey.length > 0 && modelCatalog.some((option) => option.key === memberModelKey)
      ? memberModelKey
      : (modelCatalog[0]?.key ?? "");
  const selectedModelOption: ModelCatalogOption | undefined = modelCatalog.find(
    (option) => option.key === effectiveSelectedModelKey,
  );

  const resetMemberForm = () => {
    setEditingParticipantId(null);
    setMemberName("");
    setMemberHandle("");
    setMemberModelKey("");
    setMemberModelOptions(undefined);
    setMemberRolePrompt("");
  };

  const handleSelectModelForMember = (nextKey: string) => {
    setMemberModelKey(nextKey);
    setMemberModelOptions(undefined);
    const matched = modelCatalog.find((option) => option.key === nextKey);
    if (!matched) return;
    if (memberName.trim().length === 0) {
      setMemberName(matched.providerName);
    }
    if (memberHandle.trim().length === 0) {
      setMemberHandle(normalizeParticipantHandle(matched.providerName, matched.model));
    }
  };

  const handleStartEditParticipant = (member: GroupRoomParticipant) => {
    setEditingParticipantId(member.id);
    setMemberName(member.name);
    setMemberHandle(member.handle);
    setMemberModelKey(`${member.providerInstanceId}::${member.model}`);
    setMemberModelOptions(member.modelOptions);
    setMemberRolePrompt(member.rolePrompt);
  };

  const handleSubmitParticipant = () => {
    if (!activeRoom) return;
    const picked = selectedModelOption;
    if (!picked) {
      toastManager.add({
        type: "warning",
        title: t("No models available in environment"),
      });
      return;
    }
    const finalName = memberName.trim() || picked.providerName;
    const finalHandle = normalizeParticipantHandle(memberHandle, finalName);

    if (editingParticipantId !== null) {
      const updated = updateGroupRoomParticipant(activeRoom.id, editingParticipantId, {
        name: finalName,
        handle: finalHandle,
        providerInstanceId: picked.providerInstanceId,
        model: picked.model,
        modelOptions: memberModelOptions ?? null,
        rolePrompt: memberRolePrompt,
      });
      if (updated) {
        toastManager.add({
          type: "success",
          title: t("Participant updated toast"),
          description: updated.name,
        });
        resetMemberForm();
      }
      return;
    }

    if (activeRoom.participants.length >= GROUP_ROOM_MAX_PARTICIPANTS) {
      toastManager.add({
        type: "warning",
        title: t("Max participants reached"),
      });
      return;
    }

    const added = addGroupRoomParticipant(activeRoom.id, {
      name: finalName,
      handle: finalHandle,
      providerInstanceId: picked.providerInstanceId,
      model: picked.model,
      modelOptions: memberModelOptions,
      rolePrompt: memberRolePrompt,
    });
    if (added) {
      toastManager.add({
        type: "success",
        title: t("Participant added toast"),
        description: added.name,
      });
      resetMemberForm();
    }
  };

  const handleRemoveParticipant = (member: GroupRoomParticipant) => {
    if (!activeRoom) return;
    if (removeGroupRoomParticipant(activeRoom.id, member.id)) {
      if (editingParticipantId === member.id) {
        resetMemberForm();
      }
      toastManager.add({
        type: "info",
        title: t("Participant removed toast"),
        description: member.name,
      });
    }
  };

  const addConfiguredParticipant = (
    environmentId: EnvironmentId,
    assistant: EnvironmentThreadShell | undefined,
    bot?: BotHomeSummary,
  ) => {
    if (!activeRoom || (!assistant && !bot)) return;
    const selection = assistant?.modelSelection;
    const fallback = selectedModelOption;
    const model = selection?.model ?? fallback?.model;
    const providerInstanceId = selection?.instanceId ?? fallback?.providerInstanceId;
    if (!model || !providerInstanceId) return;
    const name = bot?.name ?? assistant!.title;
    const detail = assistant?.assistantProfile
      ? readAssistantDetailRolePrompt(assistant, locale)
      : null;
    const threadId = bot?.threadId ?? assistant?.id;
    const fields = {
      name,
      handle: normalizeParticipantHandle(bot?.slug ?? name, name),
      providerInstanceId,
      model,
      modelOptions: selection?.options,
      rolePrompt: detail?.rolePrompt ?? "",
      ...(bot ? { botId: bot.id, botAvatar: bot.avatar } : {}),
    };
    const assistantRef = threadId ? { environmentId, threadId } : undefined;
    const added =
      bot && editingParticipantId !== null
        ? updateGroupRoomParticipant(activeRoom.id, editingParticipantId, {
            ...fields,
            modelOptions: selection?.options ?? null,
            assistantRef: assistantRef ?? null,
            assistantThreadId: threadId ?? null,
            threadRef: null,
          })
        : addGroupRoomParticipant(activeRoom.id, {
            ...fields,
            assistantRef,
            assistantThreadId: threadId,
          });
    if (added) resetMemberForm();
    if (added && assistant && detail && !detail.hasFullProfile) {
      hydrateParticipantAssistantInstructions({
        roomId: activeRoom.id,
        participantId: added.id,
        initialRolePrompt: added.rolePrompt,
        assistant,
        locale,
      });
    }
  };

  const handleAddAssistantParticipant = (assistant: EnvironmentThreadShell) =>
    addConfiguredParticipant(assistant.environmentId, assistant);
  const handleAddBotParticipant = (
    environmentId: EnvironmentId,
    bot: BotHomeSummary,
    assistant: EnvironmentThreadShell | undefined,
  ) => addConfiguredParticipant(environmentId, assistant, bot);

  return {
    editingParticipantId,
    memberName,
    setMemberName,
    memberHandle,
    setMemberHandle,
    memberModelOptions,
    setMemberModelOptions,
    memberRolePrompt,
    setMemberRolePrompt,
    modelCatalog,
    effectiveSelectedModelKey,
    selectedModelOption,
    resetMemberForm,
    handleSelectModelForMember,
    handleStartEditParticipant,
    handleSubmitParticipant,
    handleRemoveParticipant,
    handleAddAssistantParticipant,
    handleAddBotParticipant,
  };
}
