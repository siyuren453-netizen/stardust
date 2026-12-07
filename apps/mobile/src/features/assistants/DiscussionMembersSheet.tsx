import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { assistantAllowsDelegation } from "../../custom/assistantProfiles";
import { uuidv4 } from "../../lib/uuid";
import { BotAction, BotSheet } from "./MobileBotSheetControls";
import type { DiscussionRoom } from "./room-store";

export function DiscussionMembersSheet({
  room,
  threads,
  environmentId,
  canOperate,
  dispatchActive,
  avatar,
  editRoom,
  onClose,
}: {
  room: DiscussionRoom;
  threads: readonly EnvironmentThreadShell[];
  environmentId: EnvironmentId;
  canOperate: boolean;
  dispatchActive: boolean;
  avatar: (assistantId: ThreadId, size: number) => ReactNode;
  editRoom: (edit: (room: DiscussionRoom) => DiscussionRoom) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const memberOptions = new Map(room.members.map((member) => [member.assistantId, member.name]));
  for (const entry of threads) {
    if (
      entry.environmentId === environmentId &&
      !entry.archivedAt &&
      !entry.deletedAt &&
      assistantAllowsDelegation(entry.assistantProfile)
    )
      memberOptions.set(entry.id, entry.title);
  }
  return (
    <BotSheet title={gt("Manage members")} onClose={onClose}>
      {Array.from(memberOptions, ([id, title]) => {
        const member = room.members.find((value) => value.assistantId === id);
        return (
          <View key={id} className="gap-2 rounded-xl bg-card p-3">
            <View className="flex-row items-center gap-2">
              {avatar(id, 30)}
              <Text className="font-t3-semibold text-foreground">{title}</Text>
            </View>
            <View className="flex-row flex-wrap gap-2">
              <BotAction
                label={member ? gt("Remove member") : gt("Add member")}
                disabled={
                  !canOperate ||
                  dispatchActive ||
                  (member !== undefined && room.members.length === 1)
                }
                onPress={() =>
                  editRoom((value) => ({
                    ...value,
                    members: member
                      ? value.members.filter((current) => current.assistantId !== id)
                      : [
                          ...value.members,
                          { assistantId: id, threadId: ThreadId.make(uuidv4()), name: title },
                        ],
                    rounds: !member
                      ? value.rounds
                      : value.rounds.map((round) => ({
                          ...round,
                          replies: round.replies.map((reply) =>
                            reply.memberId === member.assistantId
                              ? {
                                  ...reply,
                                  memberName: reply.memberName ?? member.name,
                                  threadId: reply.threadId ?? member.threadId,
                                }
                              : reply,
                          ),
                        })),
                  }))
                }
              />
              {member ? (
                <BotAction
                  label={member.muted ? gt("Unmute member") : gt("Mute member")}
                  disabled={!canOperate}
                  onPress={() =>
                    editRoom((value) => ({
                      ...value,
                      members: value.members.map((current) =>
                        current.assistantId === id
                          ? { ...current, muted: !current.muted }
                          : current,
                      ),
                    }))
                  }
                />
              ) : null}
            </View>
          </View>
        );
      })}
    </BotSheet>
  );
}
