import { createContext, type ReactNode } from "react";

export interface SettingsTopBarOverride {
  readonly title?: ReactNode;
  readonly trailingAction?: ReactNode;
}

/**
 * Lets the settings layout inject the shared breadcrumb and close button into child pages that
 * render their own PageTopBar (such as /settings/accounts).
 */
export const SettingsTopBarContext = createContext<SettingsTopBarOverride | null>(null);
