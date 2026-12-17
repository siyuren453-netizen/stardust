import {
  EnvironmentId,
  PullRequestUnavailableError,
  SourceControlProviderKind,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const { openLink, useOpenLink } = vi.hoisted(() => {
  const openLink = vi.fn(async () => {});
  return { openLink, useOpenLink: vi.fn((_threadRef: unknown) => openLink) };
});
vi.mock(import("~/browser/useOpenLink"), () => ({ useOpenLink }));

import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { PullRequestsUnavailableState } from "./PullRequestsUnavailableState";

const threadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};

it("explains GitHub sign-in in Chinese and opens settings on the affected machine", async () => {
  using _locale = testUiLocale("zh-CN");
  const environmentId = EnvironmentId.make("remote");
  const retry = vi.fn();
  const unavailable = (provider: string) => {
    const failure = new PullRequestUnavailableError({
      provider: SourceControlProviderKind.make(provider),
      reason: "cli-unauthenticated",
      requirement: "Sign in required.",
    });
    return (
      <PullRequestsUnavailableState
        error={failure.message}
        request={{ environmentId, failure }}
        onRetry={retry}
      />
    );
  };
  await using screen = await render(unavailable("gitlab"));
  const settings = screen.getByRole("button", { name: "打开设置" });
  const original = screen.getByText("Sign in required.");
  await expect.element(original).toBeVisible();
  expect(settings.elements()).toHaveLength(0);

  await screen.rerender(unavailable("github"));
  await expect.element(screen.getByText(/电脑.*未登录 GitHub/)).toBeVisible();
  expect(original.elements()).toHaveLength(0);
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(retry).toHaveBeenCalledOnce();
  await userEvent.click(settings);
  await vi.waitFor(() =>
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/source-control",
      search: { machine: environmentId },
      hash: "source-control-host-github",
    }),
  );
});

it("opens the host through the link-target setting, not a popup", async () => {
  await using screen = await render(
    <PullRequestsUnavailableState
      error="Not found"
      host={{
        url: "https://github.com/owner/repo/pull/1",
        openLabel: "Open on GitHub",
        threadRef,
      }}
    />,
  );
  const link = screen.container.querySelector("a")!;
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  expect(useOpenLink).toHaveBeenCalledWith(threadRef);
  expect(openLink).toHaveBeenCalledWith("https://github.com/owner/repo/pull/1", {
    event: expect.anything(),
  });
});
