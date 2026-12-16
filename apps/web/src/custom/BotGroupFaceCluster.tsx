import type { EnvironmentId } from "@t3tools/contracts";
import type { ComponentProps } from "react";
import { BotIcon } from "lucide-react";
import { AssistantAvatar } from "./AssistantAvatar";
import { useBotAvatarUrl } from "./botHomeClient";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import type { GroupRoomParticipant } from "./orchestratorRooms";

type AvatarMember = Pick<GroupRoomParticipant, "id" | "botId" | "botAvatar">;

export function BotGroupMemberAvatar({
  member,
  environmentId,
  ...avatar
}: {
  readonly member?: AvatarMember | undefined;
  readonly environmentId?: EnvironmentId | undefined;
} & ComponentProps<typeof AssistantAvatar>) {
  const avatarUrl = useBotAvatarUrl(environmentId, {
    id: member?.botId,
    avatar: member?.botAvatar,
  });
  return <AssistantAvatar {...avatar} botAvatar={member?.botAvatar} avatarUrl={avatarUrl} />;
}

export function BotGroupFaceCluster({
  participants,
  environmentId,
  preset,
}: {
  readonly participants: readonly GroupRoomParticipant[];
  readonly environmentId?: EnvironmentId | undefined;
  readonly preset?:
    | ((member: GroupRoomParticipant) => ComponentProps<typeof AssistantAvatar>["preset"])
    | undefined;
}) {
  const { t } = useOrchestratorRoomsText();
  if (participants.length === 0)
    return <BotIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />;
  return (
    <span
      role="img"
      aria-label={t("Participants count", { count: participants.length })}
      className="inline-flex shrink-0 items-center gap-1"
    >
      <span className="flex gap-0.5">
        {participants.slice(0, 3).map((member) => (
          <BotGroupMemberAvatar
            key={member.id}
            member={member}
            environmentId={environmentId}
            preset={preset?.(member)}
            size="sm"
            className="size-5"
          />
        ))}
      </span>
      <span
        aria-hidden
        className="grid min-w-4 place-items-center rounded-full bg-muted px-0.5 text-2xs tabular-nums text-muted-foreground"
      >
        {participants.length}
      </span>
    </span>
  );
}
