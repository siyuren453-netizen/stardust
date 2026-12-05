import { Suspense, lazy, type ReactNode } from "react";
import { useUiText } from "../../i18n/useUiText";

const SettingsSidebarNav = lazy(() =>
  import("../settings/SettingsSidebarNav").then((mod) => ({ default: mod.SettingsSidebarNav })),
);
const AssistantSecondaryNav = lazy(() =>
  import("./secondary/AssistantSecondaryNav").then((mod) => ({
    default: mod.AssistantSecondaryNav,
  })),
);
const ScheduleSecondaryNav = lazy(() =>
  import("./secondary/ScheduleSecondaryNav").then((mod) => ({
    default: mod.ScheduleSecondaryNav,
  })),
);
const TransferSecondaryNav = lazy(() =>
  import("./secondary/TransferSecondaryNav").then((mod) => ({
    default: mod.TransferSecondaryNav,
  })),
);

function SecondarySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">
      <h2 className="shell-secondary-heading">{title}</h2>
      <div className="px-2">{children}</div>
    </div>
  );
}

function isAssistantPage(pathname: string) {
  return pathname === "/bots" || pathname.startsWith("/bots/") || pathname === "/rooms";
}

function isSettingsListPage(pathname: string) {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

/** Whether the left column shows the thread list on this page. */
export function showsThreadList(pathname: string) {
  return (
    !isAssistantPage(pathname) &&
    !isSettingsListPage(pathname) &&
    pathname !== "/schedule" &&
    pathname !== "/transfer"
  );
}

/** The left column under the four entries: each tool page's own list, the thread list elsewhere. */
export function ShellSecondaryNav({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  const text = useUiText();
  if (isAssistantPage(pathname)) {
    return (
      <Suspense fallback={null}>
        <AssistantSecondaryNav />
      </Suspense>
    );
  }
  if (pathname === "/schedule") {
    return (
      <SecondarySection title={text("Schedule groups")}>
        <Suspense fallback={null}>
          <ScheduleSecondaryNav />
        </Suspense>
      </SecondarySection>
    );
  }
  if (pathname === "/transfer") {
    return (
      <SecondarySection title={text("Quick locations")}>
        <Suspense fallback={null}>
          <TransferSecondaryNav />
        </Suspense>
      </SecondarySection>
    );
  }
  if (isSettingsListPage(pathname)) {
    return (
      <Suspense fallback={null}>
        <SettingsSidebarNav pathname={pathname} />
      </Suspense>
    );
  }
  return children;
}
