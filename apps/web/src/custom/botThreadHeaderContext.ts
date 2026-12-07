import { createContext, type ReactNode } from "react";

export interface BotThreadHeaderSlot {
  readonly title: ReactNode;
  readonly actions: ReactNode;
}

export const BotThreadHeaderContext = createContext<BotThreadHeaderSlot | null>(null);
