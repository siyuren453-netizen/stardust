import { expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import type { PreviewPin } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { PinStore } from "./PinStore.ts";
const pin: PreviewPin = {
  id: "pin-1",
  number: 1,
  text: "按钮加宽",
  selectorChain: ["#pay"],
  tag: "button",
  elementText: "Pay",
  ancestor: null,
  relative: { x: 0.5, y: 0.5 },
  documentPosition: { x: 0.5, y: 0.5 },
  rect: { x: 0, y: 0, width: 20, height: 20 },
  pageKey: "http://localhost/page",
  createdAt: "2026-11-16T12:00:00Z",
  status: "unsent",
  screenshot: null,
  element: {
    pageUrl: "http://localhost/page",
    pageTitle: "Sample",
    tagName: "BUTTON",
    selector: "#pay",
    htmlPreview: '<button id="pay">Pay</button>',
    componentName: null,
    source: null,
    stack: [],
    styles: "",
    pickedAt: "2026-11-16T12:00:00Z",
  },
};

it.effect("atomically persists concurrent pages and preserves corrupt bytes before recovery", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "pin-store-" });
    let sequence = 0;
    const file = dir + "/preview-pins-v1.json",
      store = new PinStore(file, fs, async () => String(++sequence));
    expect(yield* Effect.promise(() => store.load("a"))).toEqual([]);
    yield* Effect.promise(() =>
      Promise.all([
        store.add("a", { ...pin, pageKey: "a" }),
        store.add("b", { ...pin, id: "2", pageKey: "b" }),
      ]),
    );
    expect(
      yield* Effect.promise(() => new PinStore(file, fs, async () => "reopen").load("a")),
    ).toEqual([{ ...pin, pageKey: "a" }]);
    expect(yield* Effect.promise(() => store.load("b"))).toHaveLength(1);
    yield* fs.writeFileString(file, "{broken-json");
    expect(yield* Effect.promise(() => store.load("a"))).toEqual([]);
    const backup = (yield* fs.readDirectory(dir)).find((name) => name.includes(".corrupt-"));
    expect(backup).toBeDefined();
    expect(yield* fs.readFileString(dir + "/" + backup)).toBe("{broken-json");
    yield* Effect.promise(() => store.add("a", { ...pin, pageKey: "a" }));
    expect(yield* Effect.promise(() => store.load("a"))).toEqual([{ ...pin, pageKey: "a" }]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("merges same-page edits without losing new pins or reverting sent status", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "pin-store-" });
    const file = dir + "/pins.json";
    const store = new PinStore(file, fs, async () => "test");
    const key = pin.pageKey;
    yield* Effect.promise(async () => {
      await Promise.all([store.add(key, pin), store.add(key, { ...pin, id: "pin-2" })]);
      await Promise.all([
        store.setFixed(key, pin.id, true),
        store.markSent(key, [pin.id]),
        store.setFixed(key, "pin-2", true),
      ]);
      const reopened = await store.setFixed(key, pin.id, false);
      expect(reopened.map(({ number, status }) => [number, status])).toEqual([
        [1, "sent"],
        [2, "fixed"],
      ]);
      await expect(store.add(key, pin)).rejects.toThrow();
      await expect(store.add("different", pin)).rejects.toThrow();
      expect(await new PinStore(file, fs, async () => "reopen").load(key)).toEqual(reopened);
    });
  }).pipe(Effect.provide(NodeServices.layer)),
);
