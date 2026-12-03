import { expect, it, vi } from "vite-plus/test";
import { parseFileTransferItem, requestFileTransferList } from "./http.ts";

it("reads the existing list endpoint and preserves the mobile fallback for an omitted list", async () => {
  const responses = [
    { ok: true, version: 4, items: [null, { id: "file", kind: "file" }] },
    { ok: true, version: 5 },
    { ok: true, version: 5 },
  ];
  const request = vi.fn(async (_path: string) => Response.json(responses.shift()));

  await expect(requestFileTransferList(request, parseFileTransferItem)).resolves.toMatchObject({
    ok: true,
    payload: { version: 4 },
    items: [{ id: "file", kind: "file" }],
  });
  expect(request).toHaveBeenCalledWith("/api/custom/file-transfer/items");
  await expect(requestFileTransferList(request, parseFileTransferItem)).resolves.toMatchObject({
    ok: false,
  });
  await expect(
    requestFileTransferList(request, parseFileTransferItem, true),
  ).resolves.toMatchObject({ ok: true, items: [] });
});
