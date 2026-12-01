import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { IncomingShareDestination } from "./incoming-share-model";

export interface IncomingSharePresentationState {
  readonly presentedShareId: string | null;
  readonly dismissedShareId: string | null;
}

export interface IncomingSharePresentationTransition {
  readonly state: IncomingSharePresentationState;
  readonly shareIdToPresent: string | null;
}

export const EMPTY_INCOMING_SHARE_PRESENTATION_STATE: IncomingSharePresentationState = {
  presentedShareId: null,
  dismissedShareId: null,
};

export function transitionIncomingSharePresentation(
  state: IncomingSharePresentationState,
  input: {
    readonly isShareSheetPresented: boolean;
    readonly pendingShareId: string | null;
  },
): IncomingSharePresentationTransition {
  if (input.isShareSheetPresented) {
    if (state.presentedShareId !== null && input.pendingShareId !== state.presentedShareId) {
      // Forget consumed presentations immediately so later handoffs can reuse their ids.
      return {
        state: EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
        shareIdToPresent: null,
      };
    }
    return { state, shareIdToPresent: null };
  }

  let nextState = state;
  if (state.presentedShareId !== null) {
    if (input.pendingShareId === state.presentedShareId) {
      return {
        state: {
          presentedShareId: null,
          dismissedShareId: state.presentedShareId,
        },
        shareIdToPresent: null,
      };
    }
    nextState = { ...state, presentedShareId: null };
  }

  if (input.pendingShareId === null) {
    return {
      state: EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
      shareIdToPresent: null,
    };
  }

  if (nextState.dismissedShareId === input.pendingShareId) {
    return { state: nextState, shareIdToPresent: null };
  }

  return {
    state: {
      presentedShareId: input.pendingShareId,
      dismissedShareId: null,
    },
    shareIdToPresent: input.pendingShareId,
  };
}

type ShareThread = Pick<
  EnvironmentThreadShell,
  | "id"
  | "environmentId"
  | "projectId"
  | "title"
  | "archivedAt"
  | "settledOverride"
  | "opens"
  | "lastVisitedAt"
  | "updatedAt"
>;

export function recentIncomingShareThreads<T extends ShareThread>(
  threads: ReadonlyArray<T>,
  currentThread: { readonly environmentId: string; readonly threadId: string } | null,
  reserved?: IncomingShareDestination,
): ReadonlyArray<T> {
  const isCurrent = (thread: T) =>
    thread.environmentId === currentThread?.environmentId && thread.id === currentThread.threadId;
  const lastOpenedAt = (thread: T) =>
    thread.opens?.openedAt ?? (Date.parse(thread.lastVisitedAt ?? "") || 0);
  return threads
    .filter(
      (thread) =>
        thread.archivedAt === null &&
        (reserved === undefined
          ? thread.settledOverride !== "settled"
          : thread.environmentId === reserved.environmentId &&
            thread.projectId === reserved.projectId &&
            thread.id === reserved.threadId),
    )
    .sort(
      (a, b) =>
        Number(isCurrent(b)) - Number(isCurrent(a)) ||
        lastOpenedAt(b) - lastOpenedAt(a) ||
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    )
    .slice(0, 8);
}
