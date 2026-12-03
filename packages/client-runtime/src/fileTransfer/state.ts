import type { EnvironmentId } from "@t3tools/contracts";
import type { FileTransferItem } from "@t3tools/contracts/file-transfer";

interface TransferHostConnection {
  readonly httpBaseUrl: string;
  readonly dpop?: { readonly environmentId?: EnvironmentId | undefined } | null | undefined;
}

export interface FileTransferAddedDropboxRecord {
  readonly item: FileTransferItem;
  readonly version: number;
}

export interface ScopedDropboxSyncState {
  readonly hostKey: string;
  readonly environmentId: EnvironmentId | null;
  readonly version: number;
  readonly retentionDays: number;
  readonly maxFileBytes: number;
  readonly items: ReadonlyArray<FileTransferItem>;
  readonly loaded: boolean;
  readonly error: string | null;
}

export type ScopedDropboxStateMap = Readonly<Record<string, ScopedDropboxSyncState>>;

export function resolveFileTransferEnvironmentId(
  explicitEnvironmentId?: EnvironmentId | null | undefined,
  connection?: TransferHostConnection | null | undefined,
): EnvironmentId | null {
  if (explicitEnvironmentId !== undefined && explicitEnvironmentId !== null) {
    const trimmed = String(explicitEnvironmentId).trim();
    if (trimmed.length > 0) {
      return explicitEnvironmentId;
    }
  }
  const dpopEnvId = connection?.dpop?.environmentId;
  if (dpopEnvId !== undefined && String(dpopEnvId).trim().length > 0) {
    return dpopEnvId;
  }
  return null;
}

export function resolveFileTransferHostKey(
  explicitEnvironmentId?: EnvironmentId | null | undefined,
  connection?: TransferHostConnection | null | undefined,
): string | null {
  const environmentId = resolveFileTransferEnvironmentId(explicitEnvironmentId, connection);
  if (environmentId !== null) {
    return `env:${String(environmentId)}`;
  }
  const baseUrl = connection?.httpBaseUrl?.trim().replace(/\/+$/u, "");
  if (baseUrl && baseUrl.length > 0) {
    return `url:${baseUrl}`;
  }
  return null;
}

export function doesFileTransferCompletionMatchHost(
  event: { readonly environmentId?: EnvironmentId | null | undefined; readonly hostKey?: string },
  activeHostKey: string | null,
  activeEnvironmentId?: EnvironmentId | null,
): boolean {
  if (
    activeEnvironmentId !== undefined &&
    activeEnvironmentId !== null &&
    event.environmentId != null
  ) {
    return event.environmentId === activeEnvironmentId;
  }
  return activeHostKey !== null
    ? event.hostKey === activeHostKey
    : event.hostKey === undefined &&
        (event.environmentId ?? null) === (activeEnvironmentId ?? null);
}

export function mergeTransferItems(
  current: readonly FileTransferItem[],
  incoming: readonly FileTransferItem[],
): readonly FileTransferItem[] {
  const incomingIds = new Set(incoming.map((item) => item.id));
  return [...incoming, ...current.filter((item) => !incomingIds.has(item.id))];
}

export function mergeDropboxItemsForHost(
  prevByHost: ScopedDropboxStateMap,
  input: {
    readonly hostKey: string;
    readonly environmentId: EnvironmentId | null;
    readonly addedRecords: ReadonlyArray<FileTransferAddedDropboxRecord>;
    readonly fallbackRetentionDays: number;
    readonly fallbackMaxFileBytes: number;
  },
): {
  readonly nextByHost: ScopedDropboxStateMap;
  readonly nextVersion: number;
} {
  const prev = prevByHost[input.hostKey];
  if (input.addedRecords.length === 0) {
    return {
      nextByHost: prevByHost,
      nextVersion: prev?.version ?? 0,
    };
  }
  let maxVersion = prev?.version ?? 0;
  for (const record of input.addedRecords) {
    maxVersion = Math.max(maxVersion, record.version);
  }
  const baseItems = prev?.items ?? [];
  const addedList = [...input.addedRecords].reverse().map((record) => record.item);
  const nextEntry: ScopedDropboxSyncState = {
    hostKey: input.hostKey,
    environmentId: input.environmentId ?? prev?.environmentId ?? null,
    version: maxVersion,
    retentionDays: prev?.retentionDays ?? input.fallbackRetentionDays,
    maxFileBytes: prev?.maxFileBytes ?? input.fallbackMaxFileBytes,
    items: mergeTransferItems(baseItems, addedList),
    loaded: true,
    error: null,
  };
  return {
    nextByHost: {
      ...prevByHost,
      [input.hostKey]: nextEntry,
    },
    nextVersion: maxVersion,
  };
}

export function applyFileTransferCompletionToDropboxStates(
  prevByHost: ScopedDropboxStateMap,
  event: {
    readonly hostKey: string;
    readonly environmentId: EnvironmentId | null;
    readonly addedDropboxItems: readonly FileTransferAddedDropboxRecord[];
  },
  options: {
    readonly fallbackRetentionDays: number;
    readonly fallbackMaxFileBytes: number;
  },
): {
  readonly nextByHost: ScopedDropboxStateMap;
  readonly updatedHostKey: string | null;
  readonly nextVersion: number | null;
} {
  if (event.addedDropboxItems.length === 0) {
    return {
      nextByHost: prevByHost,
      updatedHostKey: null,
      nextVersion: null,
    };
  }
  const merged = mergeDropboxItemsForHost(prevByHost, {
    hostKey: event.hostKey,
    environmentId: event.environmentId,
    addedRecords: event.addedDropboxItems,
    fallbackRetentionDays: options.fallbackRetentionDays,
    fallbackMaxFileBytes: options.fallbackMaxFileBytes,
  });
  return {
    nextByHost: merged.nextByHost,
    updatedHostKey: event.hostKey,
    nextVersion: merged.nextVersion,
  };
}

export function shouldApplyTransferList(
  versionAtStart: number | null,
  currentVersion: number | null,
  resultVersion: number,
): boolean {
  return (
    currentVersion === versionAtStart || currentVersion === null || resultVersion >= currentVersion
  );
}

export function hostStateFor<Value>(
  byHost: ReadonlyMap<string | null, Value>,
  hostKey: string | null,
  initial: Value,
): Value {
  return byHost.has(hostKey) ? byHost.get(hostKey)! : initial;
}

export function writeHostState<Value>(
  byHost: ReadonlyMap<string | null, Value>,
  hostKey: string | null,
  initial: Value,
  update: (previous: Value) => Value,
): ReadonlyMap<string | null, Value> {
  const previous = hostStateFor(byHost, hostKey, initial);
  const next = update(previous);
  if (Object.is(previous, next)) return byHost;
  const updated = new Map(byHost);
  if (Object.is(initial, next)) updated.delete(hostKey);
  else updated.set(hostKey, next);
  return updated;
}

export function restoreTextDraftAfterFailedSend(current: string, failed: string): string {
  return current.length === 0 ? failed : current;
}
