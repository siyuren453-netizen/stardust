import { expect, it, vi } from "vite-plus/test";
import { retryUnauthorizedTransfer, takeNextTransfer } from "./queue.ts";

it("resumes queued transfers in order once a slot is free", () => {
  const queue = ["first", "second"];
  expect(takeNextTransfer(queue, 2, 2)).toBeUndefined();
  expect(takeNextTransfer(queue, 1, 2)).toBe("first");
  expect(takeNextTransfer(queue, 0, 1)).toBe("second");
  expect(takeNextTransfer(queue, 0, 1)).toBeUndefined();
});

it("replays an unauthorized upload once with renewed credentials and skips cancelled or ambiguous failures", async () => {
  const controller = new AbortController();
  const attempt = vi.fn(async (token: string) => ({ token, status: 401 }));
  const renew = vi.fn(async () => "renewed");

  await expect(retryUnauthorizedTransfer(401, controller.signal, renew, attempt)).resolves.toEqual({
    token: "renewed",
    status: 401,
  });
  await expect(
    retryUnauthorizedTransfer(503, controller.signal, renew, attempt),
  ).resolves.toBeUndefined();
  await expect(
    retryUnauthorizedTransfer(
      401,
      controller.signal,
      async () => {
        controller.abort();
        return "renewed again";
      },
      attempt,
    ),
  ).resolves.toBeUndefined();
  expect(renew).toHaveBeenCalledTimes(1);
  expect(attempt).toHaveBeenCalledTimes(1);
});
