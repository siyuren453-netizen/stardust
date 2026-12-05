import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  ThreadId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  clearSharedPayloads,
  getResolvedSharedPayloadsAsync,
  getSharedPayloads,
  type ResolvedSharePayload,
  type SharePayload,
} from "expo-sharing";
import { msg, useGT, useMessages } from "gt-react-native";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { Keyboard, Modal, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CommonActions } from "@react-navigation/native";

import {
  buildIncomingShareDraft,
  isOwnedShareFileUri,
  selectIncomingShareAttachmentsForServer,
  type IncomingShareDestination,
  type IncomingShareDraft,
} from "./incoming-share-model";
import { createIncomingSharePayloadReader } from "./incoming-share-native";
import { IncomingShareInbox } from "./incoming-share-inbox";
import { persistComposerAttachmentFile } from "../../lib/composerImages";
import { subscribeAppActive } from "../../lib/appState";
import { coalescedRun } from "../../lib/coalescedRun";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { selectWorkspaceDetail } from "../layout/workspace/workspace-detail-selection";
import { isDraftThreadRoute } from "../threads/thread-route-state";
import { makeIncomingShareImports } from "../threads/incomingShareImport";
import { liveNewTaskFlowKeys, newTaskFlowKey } from "../threads/new-task-flow-state";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScopeDenied } from "../../state/session";
import { environmentThreadShells, startOpeningEnvironmentThread } from "../../state/threads";
import {
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
  undoComposerDraftMerge,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import {
  EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
  recentIncomingShareThreads,
  transitionIncomingSharePresentation,
} from "./incoming-share-presentation";
import {
  loadIncomingShareDrafts,
  removeIncomingShareDraft,
  writeIncomingShareDraft,
} from "./incoming-share-storage";

function receiveSharingEnabled(): boolean {
  if (Platform.OS === "android") {
    return true;
  }
  if (Platform.OS !== "ios") {
    return false;
  }
  return Constants.expoConfig?.extra?.iosPersonalTeamBuild !== true;
}

const getIncomingSharePayloads = createIncomingSharePayloadReader({
  platform: Platform.OS,
  readPayloads: getSharedPayloads,
});

async function resolvedPayloadsForFiles(): Promise<ReadonlyArray<ResolvedSharePayload>> {
  try {
    return await getResolvedSharedPayloadsAsync();
  } catch (error) {
    // Raw iOS copied file URLs remain usable; Android's File API can read content URIs when resolution fails.
    console.warn("[incoming-share] could not resolve shared file metadata", error);
    return [];
  }
}

async function incomingShareIdForPayloads(payloads: ReadonlyArray<SharePayload>): Promise<string> {
  const fingerprint = JSON.stringify(
    payloads.map((payload) => ({
      shareType: payload.shareType,
      mimeType: payload.mimeType ?? null,
      value: payload.value,
    })),
  );
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, fingerprint);
  return `share-${digest}`;
}

async function readBase64(uri: string): Promise<string> {
  const { File } = await import("expo-file-system");
  return new File(uri).base64();
}

async function readFileSize(uri: string): Promise<number | null> {
  const { File } = await import("expo-file-system");
  return new File(uri).size ?? null;
}

/** `persisted` marks a copy this app saved itself, which needs no ownership check. */
async function removeOwnedFile(uri: string, persisted = false): Promise<void> {
  if (!uri.startsWith("file:")) {
    return;
  }
  try {
    const { File, Paths } = await import("expo-file-system");
    // Delete only app-owned files; iOS open-in-place shares can reference the sender's original.
    const owned =
      persisted ||
      isOwnedShareFileUri(uri, {
        platform: Platform.OS,
        cacheUri: Paths.cache.uri,
        otherRootUris: [
          Paths.document.uri,
          ...Object.values(Paths.appleSharedContainers ?? {}).map((directory) => directory.uri),
        ],
      });
    if (!owned) {
      return;
    }
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    console.warn("[incoming-share] could not remove temporary shared file", error);
  }
}

async function removeReplayedPayloadFiles(payloads: ReadonlyArray<SharePayload>): Promise<void> {
  const uris = new Set<string>();
  for (const payload of payloads) {
    if (["image", "file", "audio", "video"].includes(payload.shareType)) {
      uris.add(payload.value);
    }
  }
  if (uris.size === 0) {
    return;
  }
  const resolvedPayloads = payloads.some((payload) =>
    ["file", "audio", "video"].includes(payload.shareType),
  )
    ? []
    : await resolvedPayloadsForFiles();
  for (const payload of resolvedPayloads) {
    if (["image", "file", "audio", "video"].includes(payload.shareType) && payload.contentUri) {
      uris.add(payload.contentUri);
    }
  }
  await Promise.all([...uris].map((uri) => removeOwnedFile(uri)));
}

// Share the queue across remounts so lifecycle notifications cannot ingest one handoff twice.
const incomingShareInbox = new IncomingShareInbox({
  loadDrafts: loadIncomingShareDrafts,
  writeDraft: writeIncomingShareDraft,
  removeDraft: removeIncomingShareDraft,
  getPayloads: getIncomingSharePayloads,
  clearPayloads: clearSharedPayloads,
  buildDraft: async ({ payloads, id, createdAt }) => {
    const cleanupUris = new Set<string>();
    const persistedUris = new Set<string>();
    const hasGenericFilePayload = payloads.some((payload) =>
      ["file", "audio", "video"].includes(payload.shareType),
    );
    const resolvedPayloads =
      !hasGenericFilePayload && payloads.some((payload) => payload.shareType === "image")
        ? await resolvedPayloadsForFiles()
        : [];
    const draft = await buildIncomingShareDraft({
      payloads,
      resolvedPayloads,
      fileReader: {
        readBase64,
        persistFile: async (uri, name) => {
          const persistedUri = await persistComposerAttachmentFile(
            uri,
            name,
            PROVIDER_SEND_TURN_MAX_FILE_BYTES,
          );
          persistedUris.add(persistedUri);
          return persistedUri;
        },
        readSize: readFileSize,
        removeOwnedFile: (uri) => {
          cleanupUris.add(uri);
        },
      },
      id,
      createdAt,
    });
    return {
      draft,
      cleanup: async () => {
        await Promise.all(
          [...cleanupUris].map((uri) => removeOwnedFile(uri, persistedUris.has(uri))),
        );
      },
      rollback: async () => {
        await Promise.all([...persistedUris].map((uri) => removeOwnedFile(uri, true)));
      },
    };
  },
  cleanupReplayedPayloads: removeReplayedPayloadFiles,
  idForPayloads: incomingShareIdForPayloads,
  now: () => new Date().toISOString(),
  onClearError: (error) => {
    console.warn("[incoming-share] could not acknowledge native payload", error);
  },
  onCleanupError: (error) => {
    console.warn("[incoming-share] could not remove temporary shared file", error);
  },
});

interface IncomingShareSnapshot {
  readonly drafts: ReadonlyArray<IncomingShareDraft>;
  readonly isLoading: boolean;
}

let snapshot: IncomingShareSnapshot = { drafts: [], isLoading: true };
const snapshotListeners = new Set<() => void>();
let presentation = EMPTY_INCOMING_SHARE_PRESENTATION_STATE;
let appendingShareId: string | null = null;
interface IncomingShareDestinationChoice {
  readonly share: IncomingShareDraft;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}

const shareDestinationAtom = Atom.make<IncomingShareDestinationChoice | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:incoming-share-destination"),
);

// A share that arrives while a new-task draft is on screen goes into that draft, by its flow key.
const handedSharesAtom = Atom.make<Readonly<Record<string, string>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:incoming-share-handed"),
);

/** The share handed to the open draft of `flowKey`, if any. */
export const handedShareIdAtom = Atom.family((flowKey: string) =>
  Atom.make((get) => get(handedSharesAtom)[flowKey] ?? null).pipe(
    Atom.withLabel("mobile:incoming-share-handed:flow"),
  ),
);

export const noHandedShareIdAtom = Atom.make<string | null>(null).pipe(
  Atom.withLabel("mobile:incoming-share-handed:none"),
);

function isPendingShare(shareId: string | undefined): boolean {
  return shareId !== undefined && snapshot.drafts.some((draft) => draft.id === shareId);
}

function openDraftHasPendingShare(route: { readonly key: string; readonly params?: object }) {
  const draft = (route.params as { draft?: { incomingShareId?: string | string[] } }).draft;
  const routeShareId = Array.isArray(draft?.incomingShareId)
    ? draft.incomingShareId[0]
    : draft?.incomingShareId;
  const flowKey = newTaskFlowKey(route);
  return (
    isPendingShare(routeShareId) ||
    (flowKey !== undefined && isPendingShare(appAtomRegistry.get(handedSharesAtom)[flowKey]))
  );
}

function handShareToOpenDraft(
  route: { readonly key: string; readonly params?: object },
  shareId: string,
): boolean {
  const flowKey = newTaskFlowKey(route);
  if (flowKey === undefined || openDraftHasPendingShare(route)) return false;
  const handed = appAtomRegistry.get(handedSharesAtom);
  if (Object.values(handed).includes(shareId)) return false;
  appAtomRegistry.set(handedSharesAtom, { ...handed, [flowKey]: shareId });
  return true;
}

function publish(drafts: ReadonlyArray<IncomingShareDraft>) {
  snapshot = { drafts, isLoading: false };
  for (const listener of snapshotListeners) listener();
  presentPendingIncomingShare();
}

function subscribeIncomingShares(onChange: () => void) {
  snapshotListeners.add(onChange);
  return () => {
    snapshotListeners.delete(onChange);
  };
}

function getIncomingShareSnapshot() {
  return snapshot;
}

function reportRefreshFailure(cause: unknown) {
  console.warn(
    "[incoming-share] refresh failed",
    cause,
    cause instanceof Error ? cause.cause : null,
  );
  const error =
    cause instanceof Error ? cause : new Error(m(msg("Could not import shared content.")));
  Dialog.alert(m(msg("Could not import shared content")), error.message, [
    { text: m(msg("Dismiss")), style: "cancel" },
    { text: m(msg("Retry")), onPress: () => void refreshIncomingShares() },
  ]);
}

// A resume while a refresh runs may carry a native handoff that refresh already
// passed, so it queues one more refresh instead of joining the running one.
const refreshIncomingShares = coalescedRun(async () => {
  const enabled = receiveSharingEnabled();
  try {
    publish(await incomingShareInbox.refresh({ ingestNative: enabled }));
  } catch (cause) {
    const persisted = await incomingShareInbox.refresh({ ingestNative: false }).catch(() => null);
    publish(persisted ?? snapshot.drafts);
    reportRefreshFailure(cause);
  }
});

export function presentPendingIncomingShare(): void {
  if (!rootNavigationRef.isReady() || appendingShareId !== null) return;
  const state = rootNavigationRef.getRootState();
  if (!state) return;
  const route = state.routes[state.index];
  const share = snapshot.drafts[0] ?? null;
  const choice = appAtomRegistry.get(shareDestinationAtom);
  if (choice && choice.share.id === share?.id) return;
  if (choice) appAtomRegistry.set(shareDestinationAtom, null);
  const transition = transitionIncomingSharePresentation(presentation, {
    isShareSheetPresented: Boolean(
      route && isDraftThreadRoute(route) && openDraftHasPendingShare(route),
    ),
    pendingShareId: share?.id ?? null,
  });
  presentation = transition.state;
  if (!share || transition.shareIdToPresent === null) return;
  const currentThread = state.routes
    .slice(0, state.index + 1)
    .findLast(
      (entry) =>
        entry.name === "AssistantChat" || (entry.name === "Thread" && !isDraftThreadRoute(entry)),
    );
  const params = currentThread?.params as
    | { environmentId?: string; threadId?: string; conversationThreadId?: string }
    | undefined;
  const threadId = params?.conversationThreadId ?? params?.threadId;
  const threads = recentIncomingShareThreads(
    appAtomRegistry
      .get(environmentThreadShells.visibleThreadShellsAtom)
      .filter(
        (thread) =>
          !readEnvironmentScopeDenied(thread.environmentId, AuthOrchestrationOperateScope),
      ),
    params?.environmentId && threadId ? { environmentId: params.environmentId, threadId } : null,
    share.destination,
  );
  if (threads.length > 0) {
    Keyboard.dismiss();
    appAtomRegistry.set(shareDestinationAtom, { share, threads });
    return;
  }
  if (share.destination?.threadId !== undefined) {
    presentation = EMPTY_INCOMING_SHARE_PRESENTATION_STATE;
    return;
  }
  openNewTaskForShare(share.id);
}

function openNewTaskForShare(shareId: string) {
  presentation = { presentedShareId: shareId, dismissedShareId: null };
  const route = rootNavigationRef.getCurrentRoute();
  if (route && isDraftThreadRoute(route) && handShareToOpenDraft(route, shareId)) return;
  rootNavigationRef.dispatch(
    selectWorkspaceDetail({
      name: "Thread",
      params: { draft: { incomingShareId: shareId } },
    }),
  );
}

function appendIncomingShareToThread(
  choice: IncomingShareDestinationChoice,
  thread: EnvironmentThreadShell,
) {
  if (appendingShareId !== null || appAtomRegistry.get(shareDestinationAtom) !== choice) return;
  appendingShareId = choice.share.id;
  appAtomRegistry.set(shareDestinationAtom, null);
  void incomingShareImports.startThreadImport({
    flowKey: `incoming-share:${choice.share.id}`,
    routeKey: rootNavigationRef.getCurrentRoute()?.key ?? "",
    draftKey: scopedThreadKey(thread.environmentId, thread.id),
    destination: {
      environmentId: thread.environmentId,
      projectId: thread.projectId,
      threadId: thread.id,
    },
    shareId: choice.share.id,
  });
}

function dismissIncomingShareDestination(shareId: string) {
  presentation = { presentedShareId: null, dismissedShareId: shareId };
  appAtomRegistry.set(shareDestinationAtom, null);
}

export function IncomingShareDestinationHost() {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const choice = useAtomValue(shareDestinationAtom);
  if (choice === null) return null;
  const { share, threads } = choice;
  const append = (thread: EnvironmentThreadShell) => appendIncomingShareToThread(choice, thread);
  const close = () => dismissIncomingShareDestination(share.id);
  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View className="flex-1 justify-end bg-black/40">
        <View
          className="max-h-[85%] rounded-t-3xl bg-screen"
          style={{ paddingBottom: insets.bottom + 12 }}
        >
          <SheetHeader presentation="inline" title={gt("Shared content")} onClose={close} />
          <ScrollView className="grow-0 px-4" keyboardShouldPersistTaps="handled">
            {threads.map((thread, index) => {
              const title = displayThreadTitle(thread.title, messages);
              return (
                <Pressable
                  key={scopedThreadKey(thread.environmentId, thread.id)}
                  accessibilityRole="button"
                  accessibilityLabel={gt("Append to {title}", { title })}
                  onPress={() => append(thread)}
                  className="min-h-[48px] justify-center gap-0.5 rounded-xl px-3 py-2 active:bg-subtle"
                >
                  {index === 0 ? (
                    <AppText textRole="caption" className="text-foreground-muted">
                      {gt("Append to existing thread")}
                    </AppText>
                  ) : null}
                  <AppText textRole="body" numberOfLines={2}>
                    {title}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
          {share.destination === undefined ? (
            <View className="px-4 pt-3">
              <Button
                fullWidth
                label={gt("New task")}
                onPress={() => {
                  if (appAtomRegistry.get(shareDestinationAtom) !== choice) return;
                  appAtomRegistry.set(shareDestinationAtom, null);
                  openNewTaskForShare(share.id);
                }}
              />
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

/** App-lifetime: loads the inbox and re-ingests native handoffs on every resume. */
export function startIncomingShareInbox(): () => void {
  void refreshIncomingShares();
  return receiveSharingEnabled()
    ? subscribeAppActive(() => void refreshIncomingShares())
    : () => {};
}

async function consumeShare(shareId: string) {
  publish(await incomingShareInbox.consume(shareId));
}

async function reserveShare(shareId: string, destination: IncomingShareDestination) {
  await waitForComposerDraftsLoaded();
  publish(await incomingShareInbox.reserve(shareId, destination));
}

async function releaseShareReservation(
  shareId: string,
  expectedDestination: IncomingShareDestination,
) {
  publish(await incomingShareInbox.releaseReservation(shareId, expectedDestination));
}

/** Moves shares into composer drafts; see makeIncomingShareImports. */
export const incomingShareImports = makeIncomingShareImports({
  registry: appAtomRegistry,
  getShare: (shareId) => snapshot.drafts.find((draft) => draft.id === shareId) ?? null,
  reserve: reserveShare,
  release: releaseShareReservation,
  consume: consumeShare,
  readDraft: getComposerDraftSnapshot,
  undoMerge: undoComposerDraftMerge,
  mergeIntoDraft: mergeComposerDraftContent,
  selectAttachments: (share, environmentId) =>
    selectIncomingShareAttachmentsForServer({
      attachments: share.attachments,
      serverConfig: appAtomRegistry.get(
        serverEnvironment.configValueAtom(EnvironmentId.make(environmentId)),
      ),
    }),
  releaseUnusedAttachments: scheduleUnusedComposerAttachmentCleanup,
  onWarnings: (warnings) => {
    Dialog.alert(m(msg("Some shared content was skipped")), warnings.join("\n"));
  },
  onImportFailure: (target, error) => {
    Dialog.alert(
      m(msg("Could not import shared content")),
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : m(msg("The shared content could not be saved.")),
      [
        {
          text: m(msg("Cancel import")),
          style: "cancel",
          onPress: () => void incomingShareImports.cancel(target),
        },
        { text: m(msg("Retry")), onPress: () => incomingShareImports.retry(target) },
      ],
      { cancelable: false },
    );
  },
  onCancelFailure: (target, error) => {
    Dialog.alert(
      m(msg("Could not cancel import")),
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : m(msg("The shared content could not be restored safely.")),
      [
        { text: m(msg("Retry import")), onPress: () => incomingShareImports.retry(target) },
        { text: m(msg("Retry cancel")), onPress: () => void incomingShareImports.cancel(target) },
      ],
      { cancelable: false },
    );
  },
  leave: (target) => {
    if (target.destination.threadId !== undefined) {
      appendingShareId = null;
      presentation = { presentedShareId: null, dismissedShareId: target.shareId };
      return;
    }
    rootNavigationRef.dispatch({
      ...CommonActions.goBack(),
      source: target.routeKey,
      target: rootNavigationRef.getRootState()?.key,
    });
  },
  onThreadImported: (destination) => {
    appendingShareId = null;
    if (destination.threadId === undefined) return;
    startOpeningEnvironmentThread(
      EnvironmentId.make(destination.environmentId),
      ThreadId.make(destination.threadId),
    );
    rootNavigationRef.dispatch(
      selectWorkspaceDetail({
        name: "Thread",
        params: { environmentId: destination.environmentId, threadId: destination.threadId },
      }),
    );
    presentPendingIncomingShare();
  },
});

/** Abandons the share imports of draft routes that left the stack. */
export function pruneIncomingShareImports(state: Parameters<typeof liveNewTaskFlowKeys>[0]) {
  const live = liveNewTaskFlowKeys(state);
  void incomingShareImports.prune(live);
  const handed = appAtomRegistry.get(handedSharesAtom);
  if (Object.keys(handed).some((flowKey) => !live.has(flowKey))) {
    appAtomRegistry.set(
      handedSharesAtom,
      Object.fromEntries(Object.entries(handed).filter(([flowKey]) => live.has(flowKey))),
    );
  }
}

export function useIncomingShare() {
  const { drafts, isLoading } = useSyncExternalStore(
    subscribeIncomingShares,
    getIncomingShareSnapshot,
  );
  return {
    pendingShare: drafts[0] ?? null,
    isLoading,
    getShare: (shareId: string) => drafts.find((draft) => draft.id === shareId) ?? null,
    releaseShareReservation,
  };
}
