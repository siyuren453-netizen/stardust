import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { saveBarkPushConfig, sendTestBarkPush } from "../../custom/barkPushClient";
import { BarkPushSettings } from "./BarkPushSettings";

vi.mock("../../custom/barkPushClient", async (original) => ({
  ...(await original<typeof import("../../custom/barkPushClient")>()),
  saveBarkPushConfig: vi.fn(async () => ({ ok: true, config: { enabled: true } })),
  sendTestBarkPush: vi.fn(async () => ({ ok: true, message: "Test sent" })),
  useBarkPushConfigState: () => ({
    loading: false,
    loaded: true,
    loadError: null,
    config: { enabled: true, configured: true, serverUrl: "https://example.com/device-key" },
  }),
}));
vi.mock("../../state/environments", async (original) => ({
  ...(await original<typeof import("../../state/environments")>()),
  usePrimaryEnvironmentId: () => null,
}));

it("masks the saved Bark URL until the user reveals it", async () => {
  await using screen = await render(<BarkPushSettings />);
  const address = screen.getByLabelText("Bark push URL");
  await expect.element(address).toHaveAttribute("type", "password");
  await screen.getByRole("button", { name: "Show Bark push URL" }).click();
  await expect.element(address).toHaveAttribute("type", "text");
  await expect.element(address).toHaveValue("https://example.com/device-key");
  await screen.getByRole("button", { name: "Hide Bark push URL" }).click();
  await expect.element(address).toHaveAttribute("type", "password");
  await address.fill("https://example.com/new-device-key");
  await screen.getByRole("button", { name: "Send test notification" }).click();
  expect(saveBarkPushConfig).toHaveBeenCalledWith(
    { enabled: true, serverUrl: "https://example.com/new-device-key" },
    null,
  );
  expect(sendTestBarkPush).toHaveBeenCalledWith(null);
  await expect.element(address).toHaveAttribute("type", "password");
});
