import type { DiscussionRoomMember, DiscussionRoomReply } from "./room-store";

function proseOutsideCode(text: string): string {
  let fence: { marker: string; length: number } | null = null;
  const outsideFences = text
    .split(/\r?\n/u)
    .map((line) => {
      const unquoted = line.replace(/^(?: {0,3}>[ \t]?)+/u, "");
      const container = unquoted.replace(/^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+/u, "");
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(container);
      if (fence) {
        if (
          marker?.[1]?.[0] === fence.marker &&
          marker[1].length >= fence.length &&
          !marker[2]?.trim()
        )
          fence = null;
        return "";
      }
      if (marker?.[1]) {
        fence = { marker: marker[1][0]!, length: marker[1].length };
        return "";
      }
      if (/^(?: {4}|\t)/u.test(unquoted)) return "";
      return line;
    })
    .join("\n");
  const delimiters = [...outsideFences.matchAll(/`+/gu)];
  const nextSameLength = new Map<number, number>();
  const closing = new Map<number, number>();
  for (let index = delimiters.length - 1; index >= 0; index--) {
    const run = delimiters[index]!;
    const next = nextSameLength.get(run[0].length);
    if (next !== undefined) closing.set(index, next);
    nextSameLength.set(run[0].length, index);
  }
  const prose: string[] = [];
  let cursor = 0;
  for (let index = 0; index < delimiters.length; index++) {
    const end = closing.get(index);
    if (end === undefined) continue;
    prose.push(outsideFences.slice(cursor, delimiters[index]!.index), " ");
    const closer = delimiters[end]!;
    cursor = closer.index + closer[0].length;
    index = end;
  }
  return prose.join("") + outsideFences.slice(cursor);
}

export function mentionedDiscussionMembers(text: string, members: readonly DiscussionRoomMember[]) {
  const prose = proseOutsideCode(text);
  const names = [...new Set(members.map((member) => member.name))]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  if (names.length === 0) return [];
  const matches = new Set(
    [
      ...prose.matchAll(
        new RegExp(`(?<![\\p{L}\\p{N}_.@\\\\])@(${names.join("|")})(?![\\p{L}\\p{N}_-])`, "giu"),
      ),
    ].map((match) => match[1]?.toLowerCase()),
  );
  return members.filter((member) => matches.has(member.name.toLowerCase()));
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
