import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import { BotGroupMemberAvatar } from "./BotGroupFaceCluster";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { CheckIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { TraitsPicker } from "../components/chat/TraitsPicker";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import type { useGroupChatRoomsParticipantForm } from "./GroupChatRoomsParticipantForm";
import { GroupRoomParticipantList } from "./GroupRoomParticipantList";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import { GROUP_ROOM_MAX_PARTICIPANTS, type GroupChatRoom } from "./orchestratorRooms";

interface GroupChatRoomsParticipantsProps {
  readonly activeRoom: GroupChatRoom;
  readonly bots: readonly BotHomeSummary[];
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly threadShellByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  readonly isActiveRoomRunning: boolean;
  readonly participantForm: ReturnType<typeof useGroupChatRoomsParticipantForm>;
  readonly openThreadPrimary: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}

export function GroupChatRoomsParticipants({
  activeRoom,
  bots,
  activeEnvironmentId,
  threads,
  threadShellByKey,
  isActiveRoomRunning,
  participantForm,
  openThreadPrimary,
}: GroupChatRoomsParticipantsProps) {
  const { t } = useOrchestratorRoomsText();
  const {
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
  } = participantForm;

  const roomAssistants = threads.filter(
    (thread) =>
      thread.assistantProfile !== undefined &&
      thread.assistantProfile.allowDelegation !== false &&
      !thread.deletedAt &&
      !thread.archivedAt &&
      !activeRoom.participants.some(
        (member) =>
          member.id !== editingParticipantId &&
          member.assistantRef?.threadId === thread.id &&
          member.assistantRef.environmentId === thread.environmentId,
      ),
  );

  const availableBots = bots.flatMap((bot) => {
    if (
      activeRoom.participants.some(
        (member) =>
          member.id !== editingParticipantId &&
          (member.botId === bot.id ||
            (bot.threadId !== null && member.assistantRef?.threadId === bot.threadId)),
      )
    )
      return [];
    const assistant = bot.threadId
      ? threadShellByKey.get(`${activeEnvironmentId}:${bot.threadId}`)
      : undefined;
    if (
      assistant?.assistantProfile?.allowDelegation === false ||
      assistant?.archivedAt ||
      assistant?.deletedAt
    )
      return [];
    return assistant || selectedModelOption ? [{ bot, assistant }] : [];
  });
  const otherAssistants = roomAssistants.filter(
    ({ id }) => !availableBots.some(({ assistant }) => assistant?.id === id),
  );

  return (
    <section
      aria-label={t("Participants panel")}
      className="flex max-h-[45dvh] shrink-0 flex-col gap-3 overflow-y-auto border-b border-border/60 bg-card/30 px-3 py-2.5 sm:px-4 sm:py-3 md:max-h-[36dvh]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-foreground">{t("Participants panel")}</span>
          <Badge size="sm" variant="secondary">
            {activeRoom.participants.length} / {GROUP_ROOM_MAX_PARTICIPANTS}
          </Badge>
        </div>
        <span className="text-2xs text-muted-foreground">{t("Participants limit hint")}</span>
      </div>

      <GroupRoomParticipantList
        activeRoom={activeRoom}
        threadShellByKey={threadShellByKey}
        isActiveRoomRunning={isActiveRoomRunning}
        handleStartEditParticipant={handleStartEditParticipant}
        handleRemoveParticipant={handleRemoveParticipant}
        openThreadPrimary={openThreadPrimary}
      />

      {/* Add / Edit participant inline form */}
      {editingParticipantId !== null ||
      activeRoom.participants.length < GROUP_ROOM_MAX_PARTICIPANTS ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-background/75 p-2.5">
          {activeEnvironmentId && availableBots.length > 0 ? (
            <div
              className="flex flex-wrap items-center gap-1"
              aria-label={t("Choose existing Bots")}
              role="group"
            >
              {availableBots.map(({ bot, assistant }) => (
                <Button
                  key={bot.id}
                  size="xs"
                  variant="outline"
                  disabled={isActiveRoomRunning}
                  onClick={() => handleAddBotParticipant(activeEnvironmentId, bot, assistant)}
                >
                  <BotGroupMemberAvatar
                    member={{ id: bot.id, botId: bot.id, botAvatar: bot.avatar }}
                    environmentId={activeEnvironmentId}
                    size="sm"
                    seed={bot.id}
                    className="size-4"
                  />
                  {bot.name}
                </Button>
              ))}
            </div>
          ) : null}
          {otherAssistants.length > 0 && editingParticipantId === null ? (
            <div className="flex flex-wrap items-center gap-1">
              {otherAssistants.map((assistant) => (
                <Button
                  key={assistant.environmentId + ":" + assistant.id}
                  size="xs"
                  variant="outline"
                  disabled={isActiveRoomRunning}
                  onClick={() => handleAddAssistantParticipant(assistant)}
                >
                  <PlusIcon />
                  {assistant.title}
                </Button>
              ))}
            </div>
          ) : null}
          {modelCatalog.length === 0 ? (
            <p className="text-2xs text-muted-foreground">
              {t("No models available in environment")}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="flex min-w-0 items-center gap-1">
                  <div className="min-w-0 flex-1">
                    <Select
                      value={effectiveSelectedModelKey}
                      onValueChange={(value) => {
                        if (typeof value === "string") handleSelectModelForMember(value);
                      }}
                      disabled={isActiveRoomRunning}
                    >
                      <SelectTrigger
                        size="compact"
                        className="w-full min-w-0"
                        aria-label={t("Select model")}
                      >
                        <SelectValue>
                          {selectedModelOption
                            ? `${selectedModelOption.providerName} · ${selectedModelOption.modelName}`
                            : t("Select model")}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {modelCatalog.map((option) => (
                          <SelectItem key={option.key} value={option.key}>
                            {option.providerName} · {option.modelName}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                  {selectedModelOption ? (
                    <TraitsPicker
                      size="xs"
                      provider={selectedModelOption.driverKind}
                      instanceId={selectedModelOption.providerInstanceId}
                      models={selectedModelOption.providerModels}
                      model={selectedModelOption.model}
                      modelOptions={memberModelOptions ?? []}
                      disabled={isActiveRoomRunning}
                      allowPromptInjectedEffort={false}
                      onModelOptionsChange={(nextOptions) => setMemberModelOptions(nextOptions)}
                    />
                  ) : null}
                </div>
                <Input
                  size="compact"
                  value={memberName}
                  onChange={(event) => setMemberName(event.currentTarget.value)}
                  placeholder={t("Participant name placeholder")}
                  aria-label={t("Participant name")}
                  disabled={isActiveRoomRunning}
                />
                <Input
                  size="compact"
                  value={memberHandle}
                  onChange={(event) => setMemberHandle(event.currentTarget.value)}
                  placeholder={t("Participant handle placeholder")}
                  aria-label={t("Participant handle")}
                  disabled={isActiveRoomRunning}
                />
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <Input
                    size="compact"
                    value={memberRolePrompt}
                    onChange={(event) => setMemberRolePrompt(event.currentTarget.value)}
                    placeholder={t("Participant role prompt placeholder")}
                    aria-label={t("Participant role prompt")}
                    disabled={isActiveRoomRunning}
                  />
                </div>
                <div className="flex shrink-0 items-center justify-end gap-1.5">
                  {editingParticipantId !== null ? (
                    <Button size="xs" variant="ghost" onClick={resetMemberForm}>
                      {t("Cancel")}
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={isActiveRoomRunning || effectiveSelectedModelKey.length === 0}
                    onClick={handleSubmitParticipant}
                  >
                    {editingParticipantId !== null ? (
                      <CheckIcon aria-hidden />
                    ) : (
                      <UserPlusIcon aria-hidden />
                    )}
                    <span>{editingParticipantId !== null ? t("Save") : t("Add participant")}</span>
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
