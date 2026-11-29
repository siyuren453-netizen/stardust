import { createContext, use } from "react";

export const SplitPaneToolbarTargetContext = createContext<HTMLDivElement | null>(null);

export function useSplitPaneToolbarTarget(): HTMLDivElement | null {
  return use(SplitPaneToolbarTargetContext);
}
