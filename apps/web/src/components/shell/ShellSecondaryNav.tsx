import type { ReactNode } from "react";
import { useUiText } from "../../i18n/useUiText";
import { isSidebarUtilityPage } from "../sidebar/mainAppLocation";

export function ShellSecondaryNav({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  const text = useUiText();
  let title: string;
  if (pathname === "/settings/scheduled-tasks") title = text("Scheduled runs");
  else if (pathname === "/usage" || pathname.startsWith("/settings")) title = text("Settings");
  else if (pathname.startsWith("/bots") || pathname === "/rooms" || pathname === "/orchestrator")
    title = text("Assistant");
  else if (pathname === "/transfer") title = text("File exchange");
  else if (isSidebarUtilityPage(pathname)) title = text("Overview");
  else return children;
  return <h2 className="shell-secondary-heading">{title}</h2>;
}
