import type { EnvironmentId, EnvironmentMachineKind, ProviderDriverKind } from "@t3tools/contracts";
import type { useGlimmerProjectActions } from "./useGlimmerProjectActions";
import { createContext } from "react";
import type { ThreadListProviderEntry } from "../../shell/ThreadListPresentation";
import type { ThreadSubagentSummary } from "../../shell/threadSubagentCounts";

export const SidebarToolsHostContext = createContext<HTMLUListElement | null>(null);

// The active row reports itself, so a route change scrolls to it once it mounts.
export const RevealActiveRowContext = createContext<
  (row: HTMLElement | null, threadKey: string) => void
>(() => {});

/** Project-first rows identify their provider in the trailing status group. */
export type ThreadProviderDisplay = {
  readonly label: string;
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
};

export const ThreadProviderLabelContext = createContext<ReadonlyMap<
  string,
  ThreadProviderDisplay
> | null>(null);

export const ThreadSubagentSummaryContext = createContext<ReadonlyMap<
  string,
  ThreadSubagentSummary
> | null>(null);

export const ThreadProviderEntriesContext = createContext<ReadonlyMap<
  string,
  ReadonlyMap<string, ThreadListProviderEntry>
> | null>(null);

export const ThreadProjectNameContext = createContext<ReadonlyMap<string, string> | null>(null);

export interface SidebarEnvironmentDisplay {
  readonly hasMultipleEnvironments: boolean;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly primaryEnvironmentLabel: string | null;
  readonly environmentLabelById: ReadonlyMap<EnvironmentId, string>;
  readonly environmentMachineById: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
}

const EMPTY_SIDEBAR_ENVIRONMENT_DISPLAY: SidebarEnvironmentDisplay = {
  hasMultipleEnvironments: false,
  primaryEnvironmentId: null,
  primaryEnvironmentLabel: null,
  environmentLabelById: new Map(),
  environmentMachineById: new Map(),
};

export const SidebarEnvironmentDisplayContext = createContext<SidebarEnvironmentDisplay>(
  EMPTY_SIDEBAR_ENVIRONMENT_DISPLAY,
);

export const StatusActionsContext = createContext<ReturnType<
  typeof useGlimmerProjectActions
> | null>(null);
export const SidebarCompactRowContext = createContext<boolean>(false);
