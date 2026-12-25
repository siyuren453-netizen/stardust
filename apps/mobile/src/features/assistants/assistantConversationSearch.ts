export interface AssistantSearchableBubble {
  readonly type: string;
  readonly text?: string;
  readonly message?: {
    readonly text: string;
  };
}

export function findAssistantSearchMatches(
  bubbles: ReadonlyArray<AssistantSearchableBubble>,
  rawQuery: string,
): readonly number[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const matches: number[] = [];
  for (let index = 0; index < bubbles.length; index += 1) {
    const entry = bubbles[index];
    if (!entry) continue;
    const text =
      entry.type === "sent-message"
        ? (entry.text ?? "")
        : entry.type === "message"
          ? (entry.message?.text ?? "")
          : "";
    if (text && text.toLowerCase().includes(query)) {
      matches.push(index);
    }
  }
  return matches;
}
