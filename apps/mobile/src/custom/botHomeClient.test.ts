import { describe, expect, it, vi } from "vite-plus/test";
import type { SubscribeCustomEvents } from "./customEventsClient";

const { subscribe } = vi.hoisted(() => ({ subscribe: vi.fn<SubscribeCustomEvents>() }));
vi.mock("./customEventsClient", () => ({ subscribeCustomEvents: subscribe }));

import { botHomeClient } from "./botHomeClient";

const connection = { httpBaseUrl: "https://host.example", bearerToken: "test" };
const response = (value: object, status = 200) => new Response(JSON.stringify(value), { status });

describe("mobile Bot Home client", () => {
  it("uses authenticated host routes for snapshots, work items, profile files and import", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(response({ ok: true, bot: { id: "bot" } }))
      .mockResolvedValueOnce(response({ ok: true, bot: { id: "bot" } }))
      .mockResolvedValueOnce(response({ ok: true, bot: { id: "bot" } }))
      .mockResolvedValueOnce(response({ ok: true, preview: { sourcePath: "/bots/one" } }))
      .mockResolvedValueOnce(response({ ok: true, bot: { id: "imported" } }));
    vi.stubGlobal("fetch", fetch);
    try {
      const client = botHomeClient(connection);
      expect(await client.byThread("thread/1")).toEqual({ id: "bot" });
      await client.updateItem("bot", "item/1", { comment: { text: "Proceed", kind: "decision" } });
      await client.skill("bot", "old skill", null);
      const plan = await client.preview("/bots/one");
      expect(await client.import({ sourcePath: plan.sourcePath, threadId: "new-thread" })).toEqual({
        id: "imported",
      });
      expect(
        fetch.mock.calls.map(([url, request]) => [
          new URL(String(url)).pathname,
          request?.method,
          request?.body ? JSON.parse(String(request.body)) : null,
          new Headers(request?.headers).get("authorization"),
        ]),
      ).toEqual([
        ["/api/custom/bots/by-thread/thread%2F1", "GET", null, "Bearer test"],
        [
          "/api/custom/bots/bot/items/item%2F1",
          "PATCH",
          { comment: { text: "Proceed", kind: "decision" } },
          "Bearer test",
        ],
        ["/api/custom/bots/bot/skills/old%20skill", "DELETE", null, "Bearer test"],
        ["/api/custom/bots/import/preview", "POST", { sourcePath: "/bots/one" }, "Bearer test"],
        [
          "/api/custom/bots/import/execute",
          "POST",
          { sourcePath: "/bots/one", threadId: "new-thread" },
          "Bearer test",
        ],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refreshes from host events and ignores a late response after closing", async () => {
    const unsubscribe = vi.fn();
    subscribe.mockReset().mockReturnValue(unsubscribe);
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => response({ ok: true, bots: [] }));
    vi.stubGlobal("fetch", fetch);
    try {
      const receive = vi.fn();
      const release = botHomeClient(connection).watch(receive);
      const [, topic, listener] = subscribe.mock.calls[0]!;
      const signal = new AbortController().signal;
      expect(topic).toBe("bots");
      expect(listener.refreshOnEvent?.({ kind: "items" })).toBe(true);
      expect(await listener.poll(signal)).toEqual([]);
      listener.receive([{ id: "bot" }], signal);
      expect(receive).toHaveBeenLastCalledWith([{ id: "bot" }]);
      release();
      listener.receive([], signal);
      expect(receive).toHaveBeenLastCalledWith([{ id: "bot" }]);
      expect(unsubscribe).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
