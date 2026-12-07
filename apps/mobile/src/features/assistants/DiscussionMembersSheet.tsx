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
  const memberOptions = new Map(
    room.members.map((member) => [
      (member.environmentId ?? environmentId) + ":" + member.assistantId,
      { id: member.assistantId, title: member.name, host: member.environmentId ?? environmentId },
    ]),
  );
  for (const entry of threads) {
    if (!entry.archivedAt && !entry.deletedAt && assistantAllowsDelegation(entry.assistantProfile))
      memberOptions.set(entry.environmentId + ":" + entry.id, {
        id: entry.id,
        title: entry.title,
        host: entry.environmentId,
      });
  }
  return (
    <BotSheet title={gt("Manage members")} onClose={onClose}>
      {Array.from(memberOptions, ([key, { id, title, host }]) => {
        const member = room.members.find(
          (value) => value.assistantId === id && (value.environmentId ?? environmentId) === host,
        );
        return (
          <View key={key} className="gap-2 rounded-xl bg-card p-3">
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
                      ? value.members.filter((current) => current !== member)
                      : [
                          ...value.members,
                          {
                            assistantId: id,
                            threadId: host === environmentId ? ThreadId.make(uuidv4()) : id,
                            name: title,
                            ...(host === environmentId ? {} : { environmentId: host }),
                          },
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
                  disabled={!canOperate || dispatchActive}
                  onPress={() =>
                    editRoom((value) => ({
                      ...value,
                      members: value.members.map((current) =>
                        current === member ? { ...current, muted: !current.muted } : current,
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
