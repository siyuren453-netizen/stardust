import { parseBotMascot, type BotMascotId } from "@t3tools/shared/custom/orca-bot-mascots";

const assets = import.meta.glob<string>("./botMascots/*.webp", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});

export function getBotMascotUrl(avatar: unknown): string | undefined {
  const id: BotMascotId | null = parseBotMascot(avatar);
  return id === null ? undefined : assets[`./botMascots/${id}.webp`];
}
