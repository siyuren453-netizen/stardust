import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../test/render";

const state = vi.hoisted(() => ({
  threads: [] as EnvironmentThreadShell[],
}));

vi.mock("../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/entities")>()),
  useProjects: () => [],
  useQuietThreadShells: () => state.threads,
}));

vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({ handleNewThread: vi.fn() }),
}));

import { MasterOrchestratorPage } from "./MasterOrchestratorPage";

it("keeps an existing binding distinct from an empty picker search", async () => {
  const environmentId = EnvironmentId.make("env-local");
  const projectId = ProjectId.make("project");
  state.threads = [
    {
      environmentId,
      projectId,
      id: ThreadId.make("master"),
      title: "Main workspace",
      updatedAt: "2026-11-28T10:00:00.000Z",
    } as EnvironmentThreadShell,
  ];
  await using screen = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <MasterOrchestratorPage />
    </RegistryContext.Provider>,
  );

  await expect.element(screen.getByText("No master thread bound")).toBeVisible();
  await screen.getByRole("button", { name: "Bind master thread", exact: true }).click();
  await page.getByRole("button", { name: /Main workspace/ }).click();

  await screen.getByRole("button", { name: "Change master thread" }).click();
  await page.getByRole("searchbox").fill("no such thread");
  await expect.element(page.getByText("No matching threads")).toBeVisible();
  await expect.element(screen.getByText("No master thread bound")).not.toBeInTheDocument();

  await page.getByRole("searchbox").fill("Main");
  await expect.element(page.getByRole("button", { name: /Main workspace/ })).toBeVisible();
});

it("keeps zero-count situation dots neutral and uses neutral style on disabled send button", async () => {
  state.threads = [];
  await using screen = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <MasterOrchestratorPage />
    </RegistryContext.Provider>,
  );

  const dots = [...screen.container.querySelectorAll("[data-situation-dot]")];
  expect(dots).toHaveLength(4);
  for (const dot of dots) {
    expect(dot.getAttribute("data-situation-dot")).toBe("neutral");
  }

  const sendButton = screen.getByRole("button", { name: "Send to master" }).element();
  expect(sendButton).toBeDisabled();
  expect(sendButton.className).toContain("bg-secondary");
  expect(sendButton.className).not.toContain("bg-primary");
});
