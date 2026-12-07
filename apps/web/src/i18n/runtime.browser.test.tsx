import { expect, it } from "vite-plus/test";

import { displayThreadTitle, uiText } from "./index";
import { getI18nSnapshot, startI18n, whenLocaleReady } from "./runtime";

function stubDesktopBridge(languages: readonly string[]): Disposable {
  const host = window as { desktopBridge?: unknown };
  host.desktopBridge = { getPreferredSystemLanguages: () => languages };
  return { [Symbol.dispose]: () => delete host.desktopBridge };
}

it("follows the OS language on desktop, where navigator.languages is pinned to en-US", async () => {
  using _bridge = stubDesktopBridge(["zh-Hans-CN", "en-US"]);
  startI18n();
  await whenLocaleReady();
  expect(getI18nSnapshot().locale).toBe("zh");
  expect(displayThreadTitle("New thread")).toBe("新会话");
  expect(uiText("Reset credits ({count})", { count: 3 })).toBe("重置机会（3 次）");
});
