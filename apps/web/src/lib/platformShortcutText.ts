import { isMacPlatform } from "@t3tools/shared/keybindings";

import { platformProfile } from "./PlatformProfile";

/**
 * Rewrites "Ctrl+Shift+V"-style hints inside copy to macOS glyphs ("⌘⇧V"). Use it only for
 * hints whose handler accepts Cmd wherever it accepts Ctrl.
 */
export function platformShortcutText(text: string, platform = platformProfile.platform): string {
  if (!isMacPlatform(platform)) return text;
  return text
    .replace(/Command\/Ctrl\+/g, "⌘")
    .replace(/Ctrl\+/g, "⌘")
    .replace(/Alt\+/g, "⌥")
    .replace(/Shift\+/g, "⇧")
    .replace(/([⌘⌥⇧])Enter\b/g, "$1↩")
    .replace(/([⌘⌥⇧])Up\b/g, "$1↑")
    .replace(/([⌘⌥⇧])Down\b/g, "$1↓");
}
