import { EnvironmentId, MessageId, ThreadId, type AssistantCitation } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  assistantCitationFromLocation,
  assistantCitationNavigation,
} from "../../lib/assistantCitationNavigation";
import {
  startMainAppLocationTracking,
  useCloseSettings,
  useCloseUsage,
  useNavigateToMainApp,
} from "./mainAppLocation";

const THREAD_PATH = "/environment-one/thread-one";
const BOT_SETTINGS_PATH = "/bots/assistant-one/settings?host=environment-one";

const citation: AssistantCitation = {
  version: 1,
  environmentId: EnvironmentId.make("environment-one"),
  threadId: ThreadId.make("thread-one"),
  messageId: MessageId.make("assistant-one"),
  text: "quoted reply",
  start: 0,
  end: 12,
  prefix: "",
  suffix: "",
};

function ReturnControls() {
  const closeSettings = useCloseSettings();
  const closeUsage = useCloseUsage();
  const navigateToMainApp = useNavigateToMainApp();
  return (
    <>
      <button type="button" onClick={() => void closeSettings()}>
        Close settings
      </button>
      <button type="button" onClick={() => void closeUsage()}>
        Close usage
      </button>
      <button type="button" onClick={() => void navigateToMainApp()}>
        Back to app
      </button>
    </>
  );
}

// The tracker records on onResolved, which the router emits only once React commits the page.
async function settled(router: AnyRouter, navigation: Promise<void>) {
  await navigation;
  await vi.waitFor(() =>
    expect(router.state.resolvedLocation?.href).toBe(router.state.location.href),
  );
}

describe("main app return location", () => {
  it.each([
    { page: "the Bot list", paths: [BOT_SETTINGS_PATH, "/bots"] },
    { page: "Bot settings", paths: [BOT_SETTINGS_PATH] },
  ])("returns to the prior thread from $page", async ({ paths }) => {
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    for (const href of paths) {
      await settled(router, router.navigate({ href }));
    }
    await userEvent.click(screen.getByRole("button", { name: "Back to app" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe(THREAD_PATH));
  });

  it("falls back to root when Bot settings opened directly", async () => {
    await using screen = await render(<ReturnControls />, { router: BOT_SETTINGS_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await userEvent.click(screen.getByRole("button", { name: "Back to app" }));
    await vi.waitFor(() => expect(router.state.location.href).toBe("/"));
  });

  it.each(["/welcome", "/approve-agent"])(
    "retains the prior thread after visiting %s",
    async (href) => {
      await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
      const router = screen.router!;
      using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

      await settled(router, router.navigate({ href }));
      await settled(router, router.navigate({ href: "/bots" }));
      await userEvent.click(screen.getByRole("button", { name: "Back to app" }));
      await vi.waitFor(() => expect(router.state.location.href).toBe(THREAD_PATH));
    },
  );

  it("closes Usage without leaving the current document when the app started with history", async () => {
    await using screen = await render(<ReturnControls />, { router: "/" });
    const router = screen.router!;
    await settled(router, router.navigate({ href: THREAD_PATH }));
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };
    using go = vi.spyOn(router.history, "go");

    await settled(router, router.navigate({ href: "/usage" }));
    await userEvent.click(screen.getByRole("button", { name: "Close usage" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
    expect(go).not.toHaveBeenCalled();
  });

  it("returns to the thread without re-opening the quote source it was opened at", async () => {
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    const returnLocation = async (from: string, control: string) => {
      await settled(router, router.navigate(assistantCitationNavigation(citation, null)));
      expect(assistantCitationFromLocation(router.state.location.href)).toEqual(citation);
      await settled(router, router.navigate({ href: from }));
      await userEvent.click(screen.getByRole("button", { name: control }));
      await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
      return router.state.location.href;
    };

    const closingUsage = await returnLocation("/usage", "Close usage");
    const sidebarBack = await returnLocation("/pull-requests", "Back to app");

    expect({ closingUsage, sidebarBack }).toEqual({
      closingUsage: THREAD_PATH,
      sidebarBack: THREAD_PATH,
    });
  });

  it("returns from Usage details to the settings page that opened it", async () => {
    await using screen = await render(<ReturnControls />, { router: THREAD_PATH });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/settings/accounts" }));
    await settled(router, router.navigate({ href: "/usage" }));
    await userEvent.click(screen.getByRole("button", { name: "Close usage" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/settings/accounts"));
  });

  it("returns from Settings across subpages and Usage to the prior thread", async () => {
    await using screen = await render(<ReturnControls />, { router: "/" });
    const router = screen.router!;
    await settled(router, router.navigate({ href: THREAD_PATH }));
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await settled(router, router.navigate({ href: "/settings/general" }));
    await settled(router, router.navigate({ href: "/settings/appearance" }));
    await settled(router, router.navigate({ href: "/usage" }));
    await settled(router, router.navigate({ href: "/settings/accounts" }));
    await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(THREAD_PATH));
  });

  it("falls back to root when Settings opened directly", async () => {
    await using screen = await render(<ReturnControls />, { router: "/settings/general" });
    const router = screen.router!;
    using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(router) };

    await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });
});
