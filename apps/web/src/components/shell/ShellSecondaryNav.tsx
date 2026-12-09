import { Suspense, lazy, type ReactNode } from "react";

const DirectionASettingsSidebar = lazy(() =>
  import("../settings/DirectionASettingsSidebar").then((mod) => ({
    default: mod.DirectionASettingsSidebar,
  })),
);
const AssistantSecondaryNav = lazy(() =>
  import("./secondary/AssistantSecondaryNav").then((mod) => ({
    default: mod.AssistantSecondaryNav,
  })),
);

function isAssistantPage(pathname: string) {
  return pathname === "/bots" || pathname.startsWith("/bots/") || pathname === "/rooms";
}

function isSettingsListPage(pathname: string) {
  return (
    (pathname === "/settings" || pathname.startsWith("/settings/")) &&
    pathname !== "/settings/scheduled-tasks"
  );
}

/** Whether the left column shows the thread list on this page. */
export function showsThreadList(pathname: string) {
  return !isAssistantPage(pathname) && !isSettingsListPage(pathname);
}

/** The left column under the top navigation: assistants, group rooms, settings groups, or the thread list. */
export function ShellSecondaryNav({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  if (isAssistantPage(pathname)) {
    return (
      <Suspense fallback={null}>
        <AssistantSecondaryNav />
      </Suspense>
    );
  }
  if (isSettingsListPage(pathname)) {
    return (
      <Suspense fallback={null}>
        <DirectionASettingsSidebar pathname={pathname} />
      </Suspense>
    );
  }
  return children;
}
