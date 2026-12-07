import { maskMarkdownCodeAndQuotes } from "@t3tools/shared/markdownPlainText";

const boundaryBefore = /[\s,，。:：;；!?！？(（[【>]/u;
const boundaryAfter = /[\s,，.。:：;；!?！？)）\]】、]/u;

type MentionMember = { readonly id: string; readonly name: string; readonly handle: string };

const MAX_GROUP_HANDOFF_DEPTH = 4;

export function groupMentionMatches<T extends MentionMember>(
  text: string,
  members: readonly T[],
): { readonly member: T; readonly index: number }[] {
  const matches: { member: T; index: number }[] = [];
  if (!text.includes("@")) return matches;
  const masked = maskMarkdownCodeAndQuotes(text);
  for (const match of masked.matchAll(/@/gu)) {
    const index = match.index;
    if (index > 0 && !boundaryBefore.test(masked[index - 1]!)) continue;
    const candidates = members.flatMap((member) =>
      [member.handle, member.name.trim()].flatMap((alias) => {
        const token = alias.toLowerCase();
        const end = index + 1 + token.length;
        return token &&
          masked.slice(index + 1, end).toLowerCase() === token &&
          (end === masked.length || boundaryAfter.test(masked[end]!))
          ? [{ member, length: token.length }]
          : [];
      }),
    );
    const longest = Math.max(0, ...candidates.map(({ length }) => length));
    const matchingMembers = new Set(
      candidates.filter(({ length }) => length === longest).map(({ member }) => member),
    );
    for (const member of matchingMembers) matches.push({ member, index });
  }
  return matches;
}

export function resolveGroupHandoffTargets<
  T extends MentionMember & { readonly muted?: boolean | undefined },
>(
  text: string,
  members: readonly T[],
  visited: ReadonlySet<string>,
  unavailable: ReadonlySet<string>,
  depth: number,
): readonly T[] {
  if (depth >= MAX_GROUP_HANDOFF_DEPTH) return [];
  const seen = new Set(visited);
  return groupMentionMatches(text, members).flatMap(({ member }) => {
    if (seen.has(member.id) || unavailable.has(member.id) || member.muted) return [];
    seen.add(member.id);
    return [member];
  });
}
