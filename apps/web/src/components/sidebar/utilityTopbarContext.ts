import { createContext, use } from "react";

const UtilityTopbarContext = createContext(false);

export const UtilityTopbarProvider = UtilityTopbarContext.Provider;

export function useUtilityTopbarActive(): boolean {
  return use(UtilityTopbarContext);
}
