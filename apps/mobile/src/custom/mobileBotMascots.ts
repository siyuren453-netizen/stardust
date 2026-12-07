import type { BotMascotId } from "@t3tools/shared/custom/orca-bot-mascots";

export const MOBILE_BOT_MASCOTS = {
  A1: () => require("../../assets/bot-mascots/A1.webp") as number,
  B1: () => require("../../assets/bot-mascots/B1.webp") as number,
  D1: () => require("../../assets/bot-mascots/D1.webp") as number,
  E1: () => require("../../assets/bot-mascots/E1.webp") as number,
  F1: () => require("../../assets/bot-mascots/F1.webp") as number,
  G1: () => require("../../assets/bot-mascots/G1.webp") as number,
  H1: () => require("../../assets/bot-mascots/H1.webp") as number,
  H2: () => require("../../assets/bot-mascots/H2.webp") as number,
  I1: () => require("../../assets/bot-mascots/I1.webp") as number,
  J1: () => require("../../assets/bot-mascots/J1.webp") as number,
  K2: () => require("../../assets/bot-mascots/K2.webp") as number,
  L2: () => require("../../assets/bot-mascots/L2.webp") as number,
  M1: () => require("../../assets/bot-mascots/M1.webp") as number,
  N1: () => require("../../assets/bot-mascots/N1.webp") as number,
  O1: () => require("../../assets/bot-mascots/O1.webp") as number,
  P3: () => require("../../assets/bot-mascots/P3.webp") as number,
  Q1: () => require("../../assets/bot-mascots/Q1.webp") as number,
  R3: () => require("../../assets/bot-mascots/R3.webp") as number,
  S2: () => require("../../assets/bot-mascots/S2.webp") as number,
  T1: () => require("../../assets/bot-mascots/T1.webp") as number,
} satisfies Record<BotMascotId, () => number>;
