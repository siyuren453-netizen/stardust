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

function settingsBreadcrumbLabel(pathname: string): string | null {
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  return SETTINGS_BREADCRUMB_LABELS[normalizedPathname] ?? null;
}

export function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const text = useUiText();
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  const sectionLabel = settingsBreadcrumbLabel(normalizedPathname);
  const currentLabel =
    normalizedPathname === "/settings/memory"
      ? text("Memory settings")
      : sectionLabel
        ? text(m(sectionLabel))
        : text(m(SETTINGS_LABEL));

  return (
    <WorkspaceBreadcrumb ariaLabel={gt("Settings breadcrumb")}>
      {sectionLabel ? (
        <>
          <WorkspaceBreadcrumbItem className="text-sm">{m(SETTINGS_LABEL)}</WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator />
        </>
      ) : null}
      <WorkspaceBreadcrumbItem current>
        <h1 className="min-w-0 truncate text-sm font-semibold text-foreground">{currentLabel}</h1>
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
