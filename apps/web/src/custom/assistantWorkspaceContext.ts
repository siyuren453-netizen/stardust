import { createContext, type ReactNode } from "react";

export interface AssistantLiveSituationOption {
  readonly enabled: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly onToggle: () => void;
}

export const AssistantWorkspaceContext = createContext<{
  composerPlaceholder: string;
  liveContext: string | undefined;
  liveToggle: ReactNode;
  liveSituation?: AssistantLiveSituationOption | undefined;
} | null>(null);
