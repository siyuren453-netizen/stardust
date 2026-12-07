import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { botHomeClient } from "./botHomeClient";
import { fetchWebCustomApi } from "./customHttpClient";

vi.mock("./customHttpClient", () => ({ fetchWebCustomApi: vi.fn() }));

it("encodes host file names and sends uploaded bytes and type through the authenticated client", async () => {
  const environmentId = EnvironmentId.make("remote");
  const fetch = vi.mocked(fetchWebCustomApi);
  fetch.mockReset();
  const avatar = new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" });
  const payload = { ok: true, bot: { id: "bot" } };
  fetch.mockImplementation(async () => Response.json(payload));
  const api = botHomeClient(environmentId);
  await expect(api.upload("bot", avatar)).resolves.toEqual(payload.bot);
  await api.topic("bot", "relative/#path", null);
  expect(fetch.mock.calls).toEqual([
    [
      "/api/custom/bots/bot/avatar",
      { method: "POST", environmentId, body: avatar, headers: { "Content-Type": "image/webp" } },
    ],
    ["/api/custom/bots/bot/memory/topics/relative%2F%23path", { method: "DELETE", environmentId }],
  ]);
});

it("exposes import preview conflicts without returning a partial result", async () => {
  const fetch = vi.mocked(fetchWebCustomApi);
  fetch.mockReset();
  fetch.mockResolvedValueOnce(Response.json({ ok: false, error: "Missing" }, { status: 404 }));
  await expect(botHomeClient(EnvironmentId.make("remote")).preview("missing")).rejects.toThrow(
    "Missing",
  );
});
