import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { toastManager } from "../ui/toast";
import { HistorySyncButton } from "./HistorySyncButton";

vi.mock("../../state/environments", async (original) => ({
  ...(await original<typeof import("../../state/environments")>()),
  usePrimaryEnvironmentId: () => "fixture",
}));

vi.mock("../../state/entities", async (original) => ({
  ...(await original<typeof import("../../state/entities")>()),
  readProjects: () => [],
}));

vi.mock("../../state/agentSessions", () => ({
  agentSessionRescan: "scan",
  agentSessionImport: "import",
}));

vi.mock("../../state/use-atom-command", async (original) => ({
  ...(await original<typeof import("../../state/use-atom-command")>()),
  useAtomCommand: (command: unknown) => async () => ({
    _tag: "Success",
    value:
      command === "scan"
        ? { candidates: [{ projectId: "project", path: "/fixture/project" }] }
        : { importedCount: 0, updatedCount: 1, skippedCount: 1, conflictCount: 1 },
  }),
}));

it("reports updates and warns when history could not be synced safely", async () => {
  using _locale = testUiLocale("en");
  // The history button only calls its connection commands.
  await using screen = await render(<HistorySyncButton />, { router: false });
  using toast = vi.spyOn(toastManager, "add").mockReturnValue("fixture-toast");
  await screen.getByRole("button", { name: "Sync history" }).click();

  await vi.waitFor(() => {
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "warning",
        title: "History sync found conflicts",
        description: expect.stringContaining(
          "Updated 1 from earlier imports. Skipped 1. 1 conflicted; local history kept.",
        ),
      }),
    );
  });
});
