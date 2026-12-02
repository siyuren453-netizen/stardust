import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { type CSSProperties, useState } from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { resolveParkedThreadTarget } from "../components/chat/threadKeepAlive";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { SidebarInset } from "../components/ui/sidebar";
import { useComposerDraftStore } from "../composerDraftStore";
import { SplitWorkbenchHost } from "../custom/SplitWorkbenchHost";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { readThreadShells } from "../state/entities";
import { environmentThreadShells } from "../state/threads";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../threadRoutes";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";

// content-visibility: hidden skips style, layout, and paint for the parked workbench while
// preserving Chromium's cached layout boxes and scrollTop across utility-page sidebar collapses.
const HIDDEN_KEEP_ALIVE_STYLE: CSSProperties = {
  contentVisibility: "hidden",
};

function ChatRouteLayout() {
  // Keep one primary SplitWorkbenchHost + ChatView mounted across utility/modal switches
  // so returning to a thread (or cold-opening another) skips rebuilding ChatView and Tiptap.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const liveThreadRefs = useAtomValue(environmentThreadShells.threadRefsAtom);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const [parkedState, setParkedState] = useState<{
    readonly target: ThreadRouteTarget | null;
    readonly wasInLiveShell: boolean;
  }>({ target: shownTarget, wasInLiveShell: false });

  const liveKeySet = new Set(liveThreadRefs.map(scopedThreadKey));
  const parkedTarget = parkedState.target;
  const parkedDraftId =
    shownTarget === null && parkedTarget?.kind === "draft" ? parkedTarget.draftId : null;
  const parkedDraftPromoted = useComposerDraftStore((store) =>
    parkedDraftId === null ? null : store.getPromotedDraftRedirect(parkedDraftId),
  );
  const parkedDraftAlive = useComposerDraftStore((store) =>
    parkedDraftId === null ? true : store.getDraftSession(parkedDraftId) !== null,
  );

  const resolvedTarget = resolveParkedThreadTarget({
    currentParked: parkedTarget,
    shownTarget,
    getPromotedDraftRedirect: (draftId) => (draftId === parkedDraftId ? parkedDraftPromoted : null),
    isDraftAlive: (draftId) => (draftId === parkedDraftId ? parkedDraftAlive : true),
    isServerThreadEvicted: (threadRef) => {
      const refScopedKey = scopedThreadKey(threadRef);
      if (parkedState.wasInLiveShell && !liveKeySet.has(refScopedKey)) {
        return true;
      }
      if (hiddenKeys.has(threadKey(threadRef))) {
        return true;
      }
      const shell = readThreadShells().find(
        (candidate) =>
          candidate.environmentId === threadRef.environmentId &&
          candidate.id === threadRef.threadId,
      );
      return shell?.deletedAt != null || shell?.archivedAt != null;
    },
  });

  const nextWasInLiveShell =
    resolvedTarget?.kind === "server"
      ? liveKeySet.has(scopedThreadKey(resolvedTarget.threadRef)) ||
        (resolvedTarget === parkedTarget && parkedState.wasInLiveShell)
      : false;

  if (resolvedTarget !== parkedTarget || nextWasInLiveShell !== parkedState.wasInLiveShell) {
    setParkedState({ target: resolvedTarget, wasInLiveShell: nextWasInLiveShell });
  }

  const workbenchVisible = shownTarget !== null;
  const workbenchTarget = shownTarget ?? resolvedTarget;

  return (
    <>
      {shownTarget?.kind === "server" && !modalOpen ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      <div className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
        {workbenchTarget !== null ? (
          <div
            data-keep-alive-workbench={workbenchVisible ? "visible" : "hidden"}
            inert={!workbenchVisible}
            aria-hidden={!workbenchVisible || undefined}
            style={workbenchVisible ? undefined : HIDDEN_KEEP_ALIVE_STYLE}
            className={
              workbenchVisible
                ? "flex h-full min-h-0 min-w-0 flex-1"
                : "pointer-events-none invisible absolute inset-0 flex min-h-0 min-w-0 overflow-hidden"
            }
          >
            <SplitWorkbenchHost
              primaryTarget={workbenchTarget}
              suspended={false}
              background={modalOpen || !workbenchVisible}
            >
              <ThreadRouteView
                target={workbenchTarget}
                background={modalOpen || !workbenchVisible}
                keepAliveHidden={!workbenchVisible}
              />
            </SplitWorkbenchHost>
          </div>
        ) : null}
        {!workbenchVisible ? (
          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col [&>[data-slot=sidebar-inset]]:h-full! md:[&>[data-slot=sidebar-inset]]:h-full!">
            {modalOpen ? <SidebarInset className="h-dvh" /> : <Outlet />}
          </div>
        ) : null}
      </div>
      {modalOpen ? <Outlet /> : null}
      <GlobalVoiceInputIndicator hidden={modalOpen} />
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context, location }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    return { appModalPage: isAppModalPage(location.pathname) };
  },
  component: ChatRouteLayout,
  // Every match carries the whole location's params, so this layout sees the thread route's too.
  onEnter: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onStay: ({ context, params }) => retainThreadFindForRouteMatch(context.appModalPage, params),
  onLeave: () => retainThreadFindForRoute({ modalPage: false, threadRef: null }),
});

function retainThreadFindForRouteMatch(
  modalPage: boolean,
  params: Partial<Record<"environmentId" | "threadId", string>>,
) {
  const target = resolveThreadRouteTarget(params);
  retainThreadFindForRoute({
    modalPage,
    threadRef: target?.kind === "server" ? target.threadRef : null,
  });
}
