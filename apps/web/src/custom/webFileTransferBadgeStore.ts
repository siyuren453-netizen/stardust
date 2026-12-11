import { useSyncExternalStore } from "react";

export interface WebFileTransferBadgeState {
  readonly activeCount: number;
  readonly progressPercent: number | null;
  readonly hasError: boolean;
}

const INITIAL_WEB_FILE_TRANSFER_BADGE: WebFileTransferBadgeState = Object.freeze({
  activeCount: 0,
  progressPercent: null,
  hasError: false,
});

const badgeListeners = new Set<() => void>();
let currentBadge: WebFileTransferBadgeState = INITIAL_WEB_FILE_TRANSFER_BADGE;

export function publishWebFileTransferBadge(nextBadge: WebFileTransferBadgeState): void {
  if (
    nextBadge.activeCount === currentBadge.activeCount &&
    nextBadge.progressPercent === currentBadge.progressPercent &&
    nextBadge.hasError === currentBadge.hasError
  ) {
    return;
  }
  currentBadge = nextBadge;
  for (const listener of badgeListeners) {
    listener();
  }
}

export function resetWebFileTransferBadgeForTests(): void {
  badgeListeners.clear();
  currentBadge = INITIAL_WEB_FILE_TRANSFER_BADGE;
}

export function getWebFileTransferBadgeSnapshot(): WebFileTransferBadgeState {
  return currentBadge;
}

export function subscribeWebFileTransferBadge(listener: () => void): () => void {
  badgeListeners.add(listener);
  return () => {
    badgeListeners.delete(listener);
  };
}

export function useWebFileTransferBadge(): {
  readonly activeCount: number;
  readonly progressPercent: number | null;
  readonly hasError: boolean;
} {
  return useSyncExternalStore(
    subscribeWebFileTransferBadge,
    getWebFileTransferBadgeSnapshot,
    () => INITIAL_WEB_FILE_TRANSFER_BADGE,
  );
}
