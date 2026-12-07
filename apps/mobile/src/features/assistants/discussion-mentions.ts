import { groupMentionMatches } from "@t3tools/shared/custom/group-rooms";
import type { DiscussionRoomMember, DiscussionRoomReply } from "./room-store";

export function mentionedDiscussionMembers(text: string, members: readonly DiscussionRoomMember[]) {
  const named = members.map((member) => ({
    id: member.assistantId,
    name: member.name,
    handle: member.name,
  }));
  const ids = new Set(groupMentionMatches(text, named).map(({ member }) => member.id));
  return members.filter((member) => ids.has(member.assistantId));
}

export function discussionRelayTargets(
  text: string,
  members: readonly DiscussionRoomMember[],
  replies: readonly DiscussionRoomReply[],
) {
  const called = new Set(replies.map((reply) => reply.memberId));
  return mentionedDiscussionMembers(text, members).filter(
    (member) => !member.muted && !called.has(member.assistantId),
  );
}
