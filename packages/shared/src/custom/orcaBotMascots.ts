export const BOT_MASCOT_IDS = [
  "A1",
  "B1",
  "D1",
  "E1",
  "F1",
  "G1",
  "H1",
  "H2",
  "I1",
  "J1",
  "K2",
  "L2",
  "M1",
  "N1",
  "O1",
  "P3",
  "Q1",
  "R3",
  "S2",
  "T1",
] as const;

export type BotMascotId = (typeof BOT_MASCOT_IDS)[number];
export type BotMascotAvatar = `mascot:${BotMascotId}`;
const pickable = BOT_MASCOT_IDS.filter((id) => id !== "S2");

function isBotMascotId(value: unknown): value is BotMascotId {
  return BOT_MASCOT_IDS.some((id) => id === value);
}

export function mascotAvatar(id: BotMascotId): BotMascotAvatar {
  return `mascot:${id}`;
}

export function parseBotMascot(value: unknown): BotMascotId | null {
  if (typeof value !== "string" || !value.startsWith("mascot:")) return null;
  const id = value.slice(7);
  return isBotMascotId(id) ? id : null;
}

export function isBotMascotAvatar(value: unknown): value is BotMascotAvatar {
  return parseBotMascot(value) !== null;
}

export function pickBotMascotForSeed(seed: string): BotMascotId {
  let hash = 2166136261;
  for (const character of seed) {
    hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  }
  return pickable[(hash >>> 0) % pickable.length] ?? "A1";
}
