import { BOT_ITEM_STATUSES, type BotHomeSnapshot } from "@t3tools/shared/custom/orca-bot-types";
import type { GroupRoomParticipant } from "./orchestratorRooms";

export function aggregateGroupBotItems(
  homes: readonly Pick<BotHomeSnapshot, "id" | "items">[],
  members: readonly GroupRoomParticipant[],
  memberFilter: string | null,
  needsYouOnly: boolean,
) {
  const byBot = new Map(
    members.flatMap((member) => (member.botId ? [[member.botId, member] as const] : [])),
  );
  const rows = homes.flatMap((home) => {
    const owner = byBot.get(home.id);
    if (!owner) return [];
    return home.items.flatMap((item) => {
      const member = byBot.get(item.assignee) ?? owner;
      if (memberFilter !== null && member.id !== memberFilter) return [];
      if (needsYouOnly && item.status !== "needs_you") return [];
      return [{ item, member, botId: home.id }];
    });
  });
  return BOT_ITEM_STATUSES.map((status) => ({
    status,
    rows: rows
      .filter(({ item }) => item.status === status)
      .toSorted((left, right) => right.item.updatedAt.localeCompare(left.item.updatedAt)),
  }));
}
