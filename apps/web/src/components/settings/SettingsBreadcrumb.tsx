import { msg, useGT, useMessages } from "gt-react";

import { useUiText } from "../../i18n/useUiText";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

const SETTINGS_LABEL = msg("Settings");

const SETTINGS_BREADCRUMB_LABELS: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

export function useSettingsPageTitle(pathname: string) {
  const m = useMessages();
  const text = useUiText();
  const section = SETTINGS_BREADCRUMB_LABELS[pathname];
  return pathname === "/settings/memory"
    ? text("Memory settings")
    : text(m(section ?? SETTINGS_LABEL));
}

export function SettingsBreadcrumb({ title, heading }: { title: string; heading: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const Current = heading ? "h1" : "span";
  return (
    <WorkspaceBreadcrumb ariaLabel={gt("Settings breadcrumb")} className="[&_ol]:gap-2">
      <WorkspaceBreadcrumbItem className="text-xs font-normal">
        {m(SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator className="text-muted-foreground/50" />
      <WorkspaceBreadcrumbItem current>
        <Current className="min-w-0 truncate text-xs font-medium text-foreground">{title}</Current>
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
