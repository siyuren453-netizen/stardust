import { createContext, type ReactNode } from "react";

export const AssistantWorkspaceContext = createContext<{
  composerPlaceholder: string;
  liveContext: string | undefined;
  liveToggle: ReactNode;
} | null>(null);
