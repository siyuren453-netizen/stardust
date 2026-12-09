import { describe, expect, it } from "vite-plus/test";

import { platformShortcutText } from "./platformShortcutText";

describe("platformShortcutText", () => {
  it.each([
    ["Ctrl+Enter to send", "⌘↩ to send"],
    ["支持多选与 Ctrl+V 粘贴截图", "支持多选与 ⌘V 粘贴截图"],
    ["Split right (Alt+Shift+\\)", "Split right (⌥⇧\\)"],
    ["Alt+↑ / Alt+↓ 快速切轮", "⌥↑ / ⌥↓ 快速切轮"],
    ["Previous turn (Alt+Up)", "Previous turn (⌥↑)"],
    [
      "Command/Ctrl+Enter to save and send; Shift+Enter for a new line.",
      "⌘↩ to save and send; ⇧↩ for a new line.",
    ],
  ])("writes %j as macOS glyphs", (text, mac) => {
    expect(platformShortcutText(text, "MacIntel")).toBe(mac);
    expect(platformShortcutText(text, "Win32")).toBe(text);
  });
});
