export interface SseFrame {
  readonly event: string;
  readonly data: string;
  readonly id?: string | undefined;
}

export function parseSseFrames(
  chunk: string,
  carry = "",
): { readonly events: readonly SseFrame[]; readonly rest: string } {
  const combined = (carry + chunk).replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const segments = combined.split("\n\n");
  const rest = segments.pop() ?? "";
  const events: SseFrame[] = [];

  for (const rawBlock of segments) {
    if (!rawBlock.trim()) continue;
    let eventName = "message";
    let eventId: string | undefined;
    const dataLines: string[] = [];

    for (const line of rawBlock.split("\n")) {
      if (line.length === 0 || line.startsWith(":")) continue;
      const colonIndex = line.indexOf(":");
      const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
      let value = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
      if (value.startsWith(" ")) {
        value = value.slice(1);
      }
      if (field === "event") {
        eventName = value.trim() || "message";
      } else if (field === "data") {
        dataLines.push(value);
      } else if (field === "id") {
        eventId = value;
      }
    }

    if (dataLines.length > 0 || eventName !== "message") {
      events.push({
        event: eventName,
        data: dataLines.join("\n"),
        ...(eventId !== undefined ? { id: eventId } : {}),
      });
    }
  }

  return { events, rest };
}
