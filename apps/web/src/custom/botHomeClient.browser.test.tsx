import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../test/render";
import { useBotHomes } from "./botHomeClient";
import { consumeCustomEvents } from "./customEventsClient";
import { fetchWebCustomApi } from "./customHttpClient";

vi.mock("./customHttpClient", () => ({ fetchWebCustomApi: vi.fn() }));
vi.mock("./customEventsClient", () => ({ consumeCustomEvents: vi.fn() }));

function Bots() {
  const result = useBotHomes(EnvironmentId.make("remote"));
  return <output>{result?.data?.map(({ name }) => name).join(", ")}</output>;
}

it("refreshes bot data on events and releases the stream when hidden or unmounted", async () => {
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  using _visibility = visible;
  const fetch = vi.mocked(fetchWebCustomApi);
  fetch.mockReset();
  fetch.mockImplementationOnce(async () =>
    Response.json({ ok: true, bots: [{ name: "Initial" }] }),
  );
  const subscribe = vi.mocked(consumeCustomEvents);
  subscribe.mockReset();
  subscribe.mockImplementation(async () => 200);
  await using screen = await render(<Bots />);
  await expect.element(screen.getByText("Initial")).toBeInTheDocument();

  const first = subscribe.mock.calls[0]![0];
  expect(first.environmentId).toBe("remote");
  fetch.mockImplementationOnce(async () =>
    Response.json({ ok: true, bots: [{ name: "Changed" }] }),
  );
  await act(() => first.onMessage({ botId: "bot" }, "update", true));
  await expect.element(screen.getByText("Changed")).toBeInTheDocument();

  visible.mockReturnValue("hidden");
  await act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(first.signal.aborted).toBe(true);
  visible.mockReturnValue("visible");
  fetch.mockImplementationOnce(async () =>
    Response.json({ ok: true, bots: [{ name: "Visible again" }] }),
  );
  await act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.element(screen.getByText("Visible again")).toBeInTheDocument();
  const second = subscribe.mock.calls[1]![0];
  await screen.unmount();
  expect(second.signal.aborted).toBe(true);
});
