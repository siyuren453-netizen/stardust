import { msg } from "gt-react";

import { m } from "../i18n/messages";
import { stackedThreadToast, toastManager } from "./ui/toast";

export const APPEARANCE_MODE_ORDER = ["system", "light", "dark"] as const;

export function notifyThemeSaveFailure(): void {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Couldn't save theme selection")),
      description: m(msg("Try again.")),
    }),
  );
}
