import type { EnvironmentId } from "@t3tools/contracts";
import { parseBotMascot } from "@t3tools/shared/custom/orca-bot-mascots";
import type { ComponentProps } from "react";
import { BotIcon } from "lucide-react";
import { AssistantAvatar } from "./AssistantAvatar";
import { useBotAvatarUrl } from "./botHomeClient";
import { useOrchestratorRoomsText } from "./i18n/orchestratorRoomsText";
import type { GroupRoomParticipant } from "./orchestratorRooms";

const mascots = import.meta.glob<string>("./botMascots/*.webp", {
  eager: true,
  import: "default",
  query: "?url",
});

type AvatarMember = Pick<GroupRoomParticipant, "id" | "botId" | "botAvatar">;

export function BotGroupMemberAvatar({
  member,
  environmentId,
  ...fallback
}: {
  readonly member?: AvatarMember | undefined;
  readonly environmentId?: EnvironmentId | undefined;
} & ComponentProps<typeof AssistantAvatar>) {
  const mascot = parseBotMascot(member?.botAvatar);
  const custom = useBotAvatarUrl(environmentId, { id: member?.botId, avatar: member?.botAvatar });
  const source = mascot ? mascots[`./botMascots/${mascot}.webp`] : custom;
  return source ? (
    <span
      className={`relative inline-flex size-6 shrink-0 rounded-full bg-muted ${fallback.className ?? ""}`}
    >
      <img alt="" src={source} className="size-full rounded-full object-cover" />
      {fallback.statusRing === "running" ? (
        <span className="absolute right-0 bottom-0 size-2 rounded-full border border-background bg-primary" />
      ) : null}
    </span>
  ) : (
    <AssistantAvatar {...fallback} />
  );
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
      className="inline-flex shrink-0 items-center"
    >
      <span className="isolate flex -space-x-2">
        {participants.slice(0, 3).map((member) => (
          <span key={member.id} className="rounded-full bg-background p-px">
            <BotGroupMemberAvatar
              member={member}
              environmentId={environmentId}
              preset={preset?.(member)}
              size="sm"
              seed={member.id}
              className="size-5"
            />
          </span>
        ))}
      </span>
      <span
        aria-hidden
        className="-ml-1 z-10 grid min-w-4 place-items-center rounded-full border border-background bg-muted px-0.5 text-2xs tabular-nums text-muted-foreground"
      >
        {participants.length}
      </span>
    </span>
  );
}
