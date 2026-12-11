import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { Outlet, createFileRoute, redirect, useMatches } from "@tanstack/react-router";
import {
  type CSSProperties,
  Suspense,
  lazy,
  memo,
  startTransition,
  useEffect,
  useState,
} from "react";

import { ThreadRouteView } from "../components/ThreadRouteView";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import {
  BackgroundThreadContext,
  HiddenThreadContext,
  KeepAliveHiddenContext,
} from "../components/chat/backgroundThread";
import {
  resolveParkedThreadTarget,
  threadRouteTargetKey,
} from "../components/chat/threadKeepAlive";
import { useComposerDraftStore } from "../composerDraftStore";
import { SplitWorkbenchHost } from "../custom/SplitWorkbenchHost";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { readThreadShells } from "../state/entities";
import { environmentThreadShells } from "../state/threads";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../threadRoutes";
import { retainThreadFindForRoute } from "../components/chat/threadFindStore";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";

const AssistantHubPage = lazy(() =>
  import("../custom/AssistantHubPage").then((mod) => ({ default: mod.AssistantHubPage })),
);
const FileTransferPage = lazy(() =>
  import("../custom/FileTransferPage").then((mod) => ({ default: mod.FileTransferPage })),
);
const PanoramicOverviewPage = lazy(() =>
  import("../custom/PanoramicOverviewPage").then((mod) => ({ default: mod.PanoramicOverviewPage })),
);
const PanoramicFlowView = lazy(() =>
  import("../custom/PanoramicOverviewPage").then((mod) => ({ default: mod.PanoramicFlowView })),
);
const SystemMetricsPage = lazy(() =>
  import("../custom/SystemMetricsPage").then((mod) => ({ default: mod.SystemMetricsPage })),
);

// Isolate parked keep-alive layers from layout/paint propagation while keeping style recalculation
// active so Electron's compositor immediately clears `-webkit-app-region: drag` rectangles on park.
// Never put `content-visibility: hidden` on a wrapper containing `.drag-region` headers: Chromium
// skips style recalc on locked subtrees and leaves stale caption-drag rects covering active topbars.
const HIDDEN_KEEP_ALIVE_STYLE: CSSProperties = {
  contain: "layout style paint",
};

type KeepAliveUtilityPage = "overview" | "board" | "bots" | "transfer" | "metrics";

const KEEP_ALIVE_UTILITY_PAGES: readonly KeepAliveUtilityPage[] = [
  "overview",
  "board",
  "bots",
  "transfer",
  "metrics",
];
const MAX_KEEP_ALIVE_UTILITY_PAGES = 2;

function touchKeepAliveUtilityPages(
  pages: readonly KeepAliveUtilityPage[],
  activePage: KeepAliveUtilityPage | null,
): readonly KeepAliveUtilityPage[] {
  if (activePage === null) return pages;
  if (pages[pages.length - 1] === activePage && pages.length <= MAX_KEEP_ALIVE_UTILITY_PAGES) {
    return pages;
  }
  const next = pages.filter((page) => page !== activePage);
  next.push(activePage);
  return next.slice(-MAX_KEEP_ALIVE_UTILITY_PAGES);
}

function resolveKeepAliveUtilityPage(pathname: string): KeepAliveUtilityPage | null {
  switch (pathname) {
    case "/overview":
      return "overview";
    case "/board":
      return "board";
    case "/bots":
      return "bots";
    case "/transfer":
      return "transfer";
    case "/metrics":
      return "metrics";
    default:
      return null;
  }
}

const KeepAliveWorkbench = memo(function KeepAliveWorkbench({
  target,
  background,
  keepAliveHidden,
}: {
  readonly target: ThreadRouteTarget;
  readonly background: boolean;
  readonly keepAliveHidden: boolean;
}) {
  return (
    <SplitWorkbenchHost primaryTarget={target} suspended={false} background={background}>
      <ThreadRouteView target={target} background={background} keepAliveHidden={keepAliveHidden} />
    </SplitWorkbenchHost>
  );
});

const KeepAliveUtilitySlot = memo(function KeepAliveUtilitySlot({
  pageKey,
  active,
}: {
  readonly pageKey: KeepAliveUtilityPage;
  readonly active: boolean;
}) {
  const hidden = !active;
  const background = hidden;
  return (
    <div
      data-slot="workspace-utility-slot"
      data-keep-alive-utility={pageKey}
      data-keep-alive-utility-state={active ? "visible" : "hidden"}
      data-keep-alive-hidden={hidden ? "true" : undefined}
      inert={hidden}
      aria-hidden={hidden || undefined}
      style={hidden ? HIDDEN_KEEP_ALIVE_STYLE : undefined}
      className={
        active
          ? "relative z-1 flex h-full min-h-0 min-w-0 flex-1 flex-col [&>[data-slot=sidebar-inset]]:h-full! md:[&>[data-slot=sidebar-inset]]:h-full!"
          : "pointer-events-none invisible absolute inset-0 -z-10 flex min-h-0 min-w-0 flex-col overflow-hidden [&>[data-slot=sidebar-inset]]:h-full! md:[&>[data-slot=sidebar-inset]]:h-full!"
      }
    >
      <KeepAliveHiddenContext value={hidden}>
        <BackgroundThreadContext value={background}>
          <HiddenThreadContext value={background}>
            <Suspense fallback={null}>
              {pageKey === "overview" ? (
                <PanoramicOverviewPage />
              ) : pageKey === "board" ? (
                <PanoramicFlowView />
              ) : pageKey === "bots" ? (
                <AssistantHubPage />
              ) : pageKey === "transfer" ? (
                <FileTransferPage />
              ) : (
                <SystemMetricsPage />
              )}
            </Suspense>
          </HiddenThreadContext>
        </BackgroundThreadContext>
      </KeepAliveHiddenContext>
    </div>
  );
});

function ChatRouteLayout() {
  // Keep one primary SplitWorkbenchHost + ChatView mounted across utility switches
  // so returning to a thread (or cold-opening another) skips rebuilding ChatView and Tiptap.
  const shownTarget = useThreadRouteTarget();
  const routeKeepAliveUtilityPage = useMatches({
    select: (matches): KeepAliveUtilityPage | null => {
      for (let index = matches.length - 1; index >= 0; index -= 1) {
        const resolved = resolveKeepAliveUtilityPage(matches[index]!.pathname);
        if (resolved !== null) return resolved;
      }
      return null;
    },
  });
  const liveThreadRefs = useAtomValue(environmentThreadShells.threadRefsAtom);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const [parkedState, setParkedState] = useState<{
    readonly target: ThreadRouteTarget | null;
    readonly wasInLiveShell: boolean;
  }>({ target: shownTarget, wasInLiveShell: false });

  const liveKeySet = new Set(liveThreadRefs.map(scopedThreadKey));
  const parkedTarget = parkedState.target;
  const stableShownTarget =
    shownTarget !== null &&
    parkedTarget !== null &&
    threadRouteTargetKey(shownTarget) === threadRouteTargetKey(parkedTarget)
      ? parkedTarget
      : shownTarget;
  const parkedDraftId =
    stableShownTarget === null && parkedTarget?.kind === "draft" ? parkedTarget.draftId : null;
  const parkedDraftPromoted = useComposerDraftStore((store) =>
    parkedDraftId === null ? null : store.getPromotedDraftRedirect(parkedDraftId),
  );
  const parkedDraftAlive = useComposerDraftStore((store) =>
    parkedDraftId === null ? true : store.getDraftSession(parkedDraftId) !== null,
  );

  const resolvedTarget = resolveParkedThreadTarget({
    currentParked: parkedTarget,
    shownTarget: stableShownTarget,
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

  const workbenchVisible = stableShownTarget !== null;
  const workbenchTarget = stableShownTarget ?? resolvedTarget;

  // Hide the workbench container immediately via content-visibility: hidden, then defer
  // ChatView's keepAliveHidden prop until after the destination page paints its first frame
  // so leaving a long thread never synchronously re-renders 100+ message rows before paint.
  const [deferredWorkbenchHidden, setDeferredWorkbenchHidden] = useState(!workbenchVisible);
  if (workbenchVisible && deferredWorkbenchHidden) {
    setDeferredWorkbenchHidden(false);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers ChatView keep-alive quiescing until after the destination page paints its first frame
  useEffect(() => {
    if (workbenchVisible) return;
    let cancelled = false;
    let timeoutId: number | null = null;
    const frameId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        startTransition(() => {
          setDeferredWorkbenchHidden(true);
        });
      }, 0);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [workbenchVisible]);

  const effectiveWorkbenchKeepAliveHidden = !workbenchVisible && deferredWorkbenchHidden;

  const activeUtilityPage: KeepAliveUtilityPage | null = workbenchVisible
    ? null
    : routeKeepAliveUtilityPage;

  const [mountedUtilityPages, setMountedUtilityPages] = useState<readonly KeepAliveUtilityPage[]>(
    () => (activeUtilityPage !== null ? [activeUtilityPage] : []),
  );
  const nextMountedUtilityPages = touchKeepAliveUtilityPages(
    mountedUtilityPages,
    activeUtilityPage,
  );
  if (nextMountedUtilityPages !== mountedUtilityPages) {
    setMountedUtilityPages(nextMountedUtilityPages);
  }

  return (
    <>
      {stableShownTarget?.kind === "server" ? (
        <ThreadLinkPrompt threadRef={stableShownTarget.threadRef} />
      ) : null}
      <div className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
        {workbenchTarget !== null ? (
          <div
            data-keep-alive-workbench={workbenchVisible ? "visible" : "hidden"}
            data-keep-alive-hidden={!workbenchVisible ? "true" : undefined}
            inert={!workbenchVisible}
            aria-hidden={!workbenchVisible || undefined}
            style={workbenchVisible ? undefined : HIDDEN_KEEP_ALIVE_STYLE}
            className={
              workbenchVisible
                ? "relative z-1 flex h-full min-h-0 min-w-0 flex-1"
                : "pointer-events-none invisible absolute inset-0 -z-10 flex min-h-0 min-w-0 overflow-hidden"
            }
          >
            <KeepAliveWorkbench
              target={workbenchTarget}
              background={effectiveWorkbenchKeepAliveHidden}
              keepAliveHidden={effectiveWorkbenchKeepAliveHidden}
            />
          </div>
        ) : null}
        {KEEP_ALIVE_UTILITY_PAGES.map((pageKey) =>
          mountedUtilityPages.includes(pageKey) ? (
            <KeepAliveUtilitySlot
              key={pageKey}
              pageKey={pageKey}
              active={activeUtilityPage === pageKey}
            />
          ) : null,
        )}
        {!workbenchVisible && activeUtilityPage === null ? (
          <div
            data-slot="workspace-utility-slot"
            className="relative z-1 flex h-full min-h-0 min-w-0 flex-1 flex-col [&>[data-slot=sidebar-inset]]:h-full! md:[&>[data-slot=sidebar-inset]]:h-full!"
          >
            <Outlet />
          </div>
        ) : null}
      </div>
      <GlobalVoiceInputIndicator />
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: ChatRouteLayout,
  // Every match carries the whole location's params, so this layout sees the thread route's too.
  onEnter: ({ params }) => retainThreadFindForRouteMatch(params),
  onStay: ({ params }) => retainThreadFindForRouteMatch(params),
  onLeave: () => retainThreadFindForRoute({ threadRef: null }),
});

function retainThreadFindForRouteMatch(
  params: Partial<Record<"environmentId" | "threadId", string>>,
) {
  const target = resolveThreadRouteTarget(params);
  retainThreadFindForRoute({ threadRef: target?.kind === "server" ? target.threadRef : null });
}
