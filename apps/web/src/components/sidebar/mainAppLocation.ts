import { useNavigate, useRouter, type AnyRouter } from "@tanstack/react-router";

import { GUEST_PAGE_PATH } from "../../guestPage";
import { withoutAssistantCitationHash } from "../../lib/assistantCitationNavigation";
import { resolveThreadRouteTarget, type ThreadRouteTarget } from "../../threadRoutes";

const SIDEBAR_UTILITY_PREFIXES = [
  "/settings",
  "/schedule",
  "/projects",
  "/usage",
  "/pull-requests",
  "/issues",
  "/workflows",
  "/overview",
  "/board",
  "/transfer",
  "/mail",
  "/guard",
  "/metrics",
  "/orchestrator",
  "/bots",
  "/rooms",
];

function matchesRoutePrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isSidebarUtilityPage(pathname: string) {
  return SIDEBAR_UTILITY_PREFIXES.some((prefix) => matchesRoutePrefix(pathname, prefix));
}

// App URLs seen before auth or during prompt-link landing can still be return destinations.
const SHELL_LESS_PATHS = new Set([
  "/pair",
  "/connect",
  "/connect-agent",
  "/approve-agent",
  "/welcome",
  GUEST_PAGE_PATH,
]);

export function isShellLessPath(pathname: string): boolean {
  return SHELL_LESS_PATHS.has(pathname);
}

type ReturnLocation = {
  readonly href: string;
  readonly historyIndex: number | null;
  readonly threadTarget: ThreadRouteTarget | null;
};

let mainAppHref: string | null = null;
let settingsReturnLocation: ReturnLocation | null = null;
let usageReturnLocation: ReturnLocation | null = null;
let initialHistoryIndex = 0;

/** Remembers where Settings, Usage details, and the utility pages lead back to. */
export function startMainAppLocationTracking(router: AnyRouter): () => void {
  initialHistoryIndex = router.state.location.state.__TSR_index;
  mainAppHref = null;
  settingsReturnLocation = null;
  usageReturnLocation = null;
  const record = () => {
    const { pathname } = router.state.location;
    if (isShellLessPath(pathname)) return;
    const href = withoutAssistantCitationHash(router.state.location.href);
    const returnLocation = {
      href,
      // Only an entry that is exactly the return location can be stepped back to.
      historyIndex:
        href === router.state.location.href ? router.state.location.state.__TSR_index : null,
      threadTarget: resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {}),
    };
    if (!matchesRoutePrefix(pathname, "/settings") && pathname !== "/usage") {
      settingsReturnLocation = returnLocation;
    }
    if (pathname !== "/usage") usageReturnLocation = returnLocation;
    if (!isSidebarUtilityPage(pathname)) mainAppHref = href;
  };
  record();
  return router.subscribe("onResolved", record);
}

export function getUsageReturnThreadTarget() {
  return usageReturnLocation?.threadTarget ?? null;
}

export function getMainAppHref() {
  return mainAppHref;
}

export function useNavigateToMainApp() {
  const navigate = useNavigate();
  return () => navigate({ href: mainAppHref ?? "/" });
}

function createReturnHandler(
  navigate: ReturnType<typeof useNavigate>,
  router: AnyRouter,
  getReturnLocation: () => ReturnLocation | null,
) {
  return () => {
    const returnLocation = getReturnLocation();
    const href = returnLocation?.href ?? mainAppHref ?? "/";
    const returnIndex = returnLocation?.historyIndex ?? 0;
    const steps = router.state.location.state.__TSR_index - returnIndex;
    // Stepping back past this document's first entry reloads the page. Written as a negated
    // comparison so a missing (NaN) history index also falls back to client navigation.
    if (!(returnIndex > initialHistoryIndex && steps > 0)) return navigate({ href, replace: true });
    // Go back to the entry before the return page and push it again: only a push drops
    // the overlay's entries from forward history, and reusing the old entry avoids a duplicate stop.
    const unsubscribe = router.history.subscribe(() => {
      unsubscribe();
      void navigate({ href });
    });
    router.history.go(-(steps + 1));
  };
}

/** Leaves Settings for the page that opened it. */
export function useCloseSettings() {
  const navigate = useNavigate();
  const router = useRouter();
  return createReturnHandler(navigate, router, () => settingsReturnLocation);
}

/** Leaves Usage details for the page that opened it. */
export function useCloseUsage() {
  const navigate = useNavigate();
  const router = useRouter();
  return createReturnHandler(navigate, router, () => usageReturnLocation);
}
