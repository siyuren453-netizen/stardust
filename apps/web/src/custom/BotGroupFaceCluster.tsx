import type { EnvironmentId } from "@t3tools/contracts";
import { parseBotMascot } from "@t3tools/shared/custom/orca-bot-mascots";
import type { ComponentProps } from "react";
import { AssistantAvatar } from "./AssistantAvatar";
import { useBotAvatarUrl } from "./botHomeClient";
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
