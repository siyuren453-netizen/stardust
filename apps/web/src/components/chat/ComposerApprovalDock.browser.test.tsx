import { RuntimeRequestId } from "@t3tools/contracts";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ComposerApprovalDock } from "./ComposerApprovalDock";

it("selects an approval by number and waits for Enter", async () => {
  const onConfirm = vi.fn();
  await using screen = await render(
    <ComposerApprovalDock
      approval={{
        requestId: RuntimeRequestId.make("command-approval"),
        requestKind: "command",
        responseCapability: "live",
        detail: "echo hello",
        createdAt: "2026-01-01T00:00:00.000Z",
      }}
      onConfirm={onConfirm}
      disabled={false}
    />,
  );
  await screen.getByRole("region", { name: "Command approval" }).click();
  await userEvent.keyboard("3");
  await expect
    .element(screen.getByRole("button", { name: /Don't run/ }))
    .toHaveAttribute("aria-pressed", "true");
  expect(onConfirm).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith("decline");
});
