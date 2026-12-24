import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { beforeEach, vi } from "vite-plus/test";

import * as ElectronSafeStorage from "./ElectronSafeStorage.ts";

const safeStorage = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: vi.fn<() => Promise<boolean>>(),
  decryptStringAsync:
    vi.fn<(value: Buffer) => Promise<{ result: string; shouldReEncrypt: boolean }>>(),
  encryptStringAsync: vi.fn<(value: string) => Promise<Buffer>>(),
  isEncryptionAvailable: vi.fn<() => boolean>(),
  decryptString: vi.fn<(value: Buffer) => string>(),
  encryptString: vi.fn<(value: string) => Buffer>(),
}));

vi.mock("electron", () => ({ safeStorage }));

const macStorage = ElectronSafeStorage.make.pipe(
  Effect.provideService(HostProcess.Platform, "darwin"),
);
const ciphertext = Buffer.from("v10-test-ciphertext");

describe("ElectronSafeStorage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.effect("lets the event loop run while waiting for a macOS Keychain read", () =>
    Effect.gen(function* () {
      const pending = Promise.withResolvers<{ result: string; shouldReEncrypt: boolean }>();
      safeStorage.decryptStringAsync.mockReturnValue(pending.promise);
      const storage = yield* macStorage;
      const read = yield* storage
        .decryptString(ciphertext)
        .pipe(Effect.forkChild({ startImmediately: true }));

      yield* TestClock.adjust("5 seconds");
      assert.equal(read.pollUnsafe(), undefined);
      assert.deepStrictEqual(safeStorage.decryptStringAsync.mock.calls, [[ciphertext]]);
      assert.equal(safeStorage.decryptString.mock.calls.length, 0);

      pending.resolve({ result: "saved connection", shouldReEncrypt: false });
      assert.equal(yield* Fiber.join(read), "saved connection");
    }),
  );

  it.effect(
    "reports denial as unavailable and a successful read after retry recovers the ciphertext",
    () =>
      Effect.gen(function* () {
        safeStorage.decryptStringAsync
          .mockRejectedValueOnce(
            new Error(
              "safeStorage.decryptStringAsync is temporarily unavailable. Please try again.",
            ),
          )
          .mockResolvedValueOnce({ result: "saved connection", shouldReEncrypt: false });
        const storage = yield* macStorage;

        assert.instanceOf(
          yield* Effect.flip(storage.decryptString(ciphertext)),
          ElectronSafeStorage.ElectronSafeStorageKeychainAccessError,
        );
        assert.equal(yield* storage.decryptString(ciphertext), "saved connection");
        assert.deepStrictEqual(safeStorage.decryptStringAsync.mock.calls, [
          [ciphertext],
          [ciphertext],
        ]);
        assert.equal(safeStorage.decryptString.mock.calls.length, 0);
      }),
  );

  it.effect("times out a stuck native availability check without a synchronous fallback", () =>
    Effect.gen(function* () {
      const pending = Promise.withResolvers<boolean>();
      safeStorage.isAsyncEncryptionAvailable.mockReturnValue(pending.promise);
      const storage = yield* macStorage;
      const check = yield* Effect.flip(storage.isEncryptionAvailable).pipe(
        Effect.forkChild({ startImmediately: true }),
      );

      yield* TestClock.adjust("45 seconds");
      const error = yield* Fiber.join(check);
      assert.instanceOf(error, ElectronSafeStorage.ElectronSafeStorageKeychainAccessError);
      if (error._tag === "ElectronSafeStorageKeychainAccessError")
        assert.equal(error.reason, "timeout");
      assert.equal(safeStorage.isEncryptionAvailable.mock.calls.length, 0);

      pending.resolve(true);
      assert.isTrue(yield* storage.isEncryptionAvailable);
    }),
  );

  it.effect("caches the first successful macOS availability check across concurrent callers", () =>
    Effect.gen(function* () {
      const pending = Promise.withResolvers<boolean>();
      safeStorage.isAsyncEncryptionAvailable
        .mockResolvedValueOnce(false)
        .mockReturnValueOnce(pending.promise);
      const storage = yield* macStorage;
      assert.instanceOf(
        yield* Effect.flip(storage.isEncryptionAvailable),
        ElectronSafeStorage.ElectronSafeStorageKeychainAccessError,
      );
      const first = yield* storage.isEncryptionAvailable.pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      const second = yield* storage.isEncryptionAvailable.pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      pending.resolve(true);
      assert.isTrue(yield* Fiber.join(first));
      assert.isTrue(yield* Fiber.join(second));
      assert.isTrue(yield* storage.isEncryptionAvailable);
      assert.equal(safeStorage.isAsyncEncryptionAvailable.mock.calls.length, 2);
    }),
  );

  it.effect("preserves the Windows storage calls", () =>
    Effect.gen(function* () {
      safeStorage.isEncryptionAvailable.mockReturnValue(true);
      safeStorage.decryptString.mockReturnValue("saved connection");
      safeStorage.encryptString.mockReturnValue(ciphertext);
      const storage = yield* ElectronSafeStorage.make.pipe(
        Effect.provideService(HostProcess.Platform, "win32"),
      );

      assert.isTrue(yield* storage.isEncryptionAvailable);
      assert.equal(yield* storage.decryptString(ciphertext), "saved connection");
      assert.deepStrictEqual(yield* storage.encryptString("saved connection"), ciphertext);
      assert.equal(safeStorage.isAsyncEncryptionAvailable.mock.calls.length, 0);
      assert.equal(safeStorage.decryptStringAsync.mock.calls.length, 0);
      assert.equal(safeStorage.encryptStringAsync.mock.calls.length, 0);
    }),
  );
});
