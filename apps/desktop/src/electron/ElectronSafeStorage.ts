import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SynchronizedRef from "effect/SynchronizedRef";

import * as Electron from "electron";
import * as HostProcess from "@t3tools/shared/HostProcess";

const electronSafeStorageErrorFields = {
  cause: Schema.Defect(),
};

export class ElectronSafeStorageAvailabilityError extends Schema.TaggedError<ElectronSafeStorageAvailabilityError>()(
  "ElectronSafeStorageAvailabilityError",
  {
    ...electronSafeStorageErrorFields,
  },
) {
  override get message(): string {
    return "Electron safe storage failed to check encryption availability.";
  }
}

export class ElectronSafeStorageEncryptError extends Schema.TaggedError<ElectronSafeStorageEncryptError>()(
  "ElectronSafeStorageEncryptError",
  {
    ...electronSafeStorageErrorFields,
  },
) {
  override get message(): string {
    return "Electron safe storage failed to encrypt a string.";
  }
}

export class ElectronSafeStorageDecryptError extends Schema.TaggedError<ElectronSafeStorageDecryptError>()(
  "ElectronSafeStorageDecryptError",
  {
    ...electronSafeStorageErrorFields,
  },
) {
  override get message(): string {
    return "Electron safe storage failed to decrypt a string.";
  }
}

export class ElectronSafeStorageKeychainAccessError extends Schema.TaggedError<ElectronSafeStorageKeychainAccessError>()(
  "ElectronSafeStorageKeychainAccessError",
  {
    reason: Schema.Literals(["timeout", "unavailable"]),
    ...electronSafeStorageErrorFields,
  },
) {
  override get message(): string {
    return "Stardust could not access the macOS Keychain.";
  }
}

export const ElectronSafeStorageError = Schema.Union([
  ElectronSafeStorageAvailabilityError,
  ElectronSafeStorageEncryptError,
  ElectronSafeStorageDecryptError,
  ElectronSafeStorageKeychainAccessError,
]);
export type ElectronSafeStorageError = typeof ElectronSafeStorageError.Type;

export class ElectronSafeStorage extends Context.Service<
  ElectronSafeStorage,
  {
    readonly isEncryptionAvailable: Effect.Effect<
      boolean,
      ElectronSafeStorageAvailabilityError | ElectronSafeStorageKeychainAccessError
    >;
    readonly encryptString: (
      value: string,
    ) => Effect.Effect<
      Uint8Array,
      ElectronSafeStorageEncryptError | ElectronSafeStorageKeychainAccessError
    >;
    readonly decryptString: (
      value: Uint8Array,
    ) => Effect.Effect<
      string,
      ElectronSafeStorageDecryptError | ElectronSafeStorageKeychainAccessError
    >;
    readonly selectedStorageBackend: Effect.Effect<Option.Option<string>>;
  }
>()("@t3tools/desktop/electron/ElectronSafeStorage") {}

const keychainUnavailable = (cause: unknown) =>
  new ElectronSafeStorageKeychainAccessError({ reason: "unavailable", cause });

function awaitKeychain<A, E>(operation: () => Promise<A>, onError: (cause: unknown) => E) {
  return Effect.tryPromise({ try: operation, catch: onError }).pipe(
    Effect.timeoutOrElse({
      duration: "45 seconds",
      orElse: () =>
        Effect.fail(new ElectronSafeStorageKeychainAccessError({ reason: "timeout", cause: null })),
    }),
  );
}

/** @public */
export const make = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;

  if (platform === "darwin") {
    const available = yield* SynchronizedRef.make(false);
    const checkAvailability = awaitKeychain(
      () => Electron.safeStorage.isAsyncEncryptionAvailable(),
      keychainUnavailable,
    ).pipe(
      Effect.flatMap((result) =>
        result ? Effect.succeed(true) : Effect.fail(keychainUnavailable(null)),
      ),
    );
    return ElectronSafeStorage.of({
      isEncryptionAvailable: SynchronizedRef.updateAndGetEffect(available, (cached) =>
        cached ? Effect.succeed(true) : checkAvailability,
      ),
      encryptString: Effect.fn("ElectronSafeStorage.encryptString")(function (value) {
        return awaitKeychain(
          () => Electron.safeStorage.encryptStringAsync(value),
          keychainUnavailable,
        );
      }),
      decryptString: Effect.fn("ElectronSafeStorage.decryptString")(function (value) {
        return awaitKeychain(
          () => Electron.safeStorage.decryptStringAsync(Buffer.from(value)),
          // Electron 44 reports a denied/unavailable Keychain separately from invalid ciphertext.
          (cause) =>
            cause instanceof Error &&
            cause.message.includes("safeStorage.decryptStringAsync is temporarily unavailable")
              ? keychainUnavailable(cause)
              : new ElectronSafeStorageDecryptError({ cause }),
        ).pipe(Effect.map(({ result }) => result));
      }),
      selectedStorageBackend: Effect.succeedNone,
    });
  }

  return ElectronSafeStorage.of({
    isEncryptionAvailable: Effect.try({
      try: () => Electron.safeStorage.isEncryptionAvailable(),
      catch: (cause) => new ElectronSafeStorageAvailabilityError({ cause }),
    }),
    encryptString: Effect.fn("ElectronSafeStorage.encryptString")(function (value) {
      return Effect.try({
        try: () => Electron.safeStorage.encryptString(value),
        catch: (cause) => new ElectronSafeStorageEncryptError({ cause }),
      });
    }),
    decryptString: Effect.fn("ElectronSafeStorage.decryptString")(function (value) {
      return Effect.try({
        try: () => Electron.safeStorage.decryptString(Buffer.from(value)),
        catch: (cause) => new ElectronSafeStorageDecryptError({ cause }),
      });
    }),
    selectedStorageBackend: Effect.sync(() => {
      if (platform !== "linux") {
        return Option.none();
      }
      try {
        return Option.fromNullishOr(Electron.safeStorage.getSelectedStorageBackend());
      } catch {
        return Option.none();
      }
    }),
  });
});

export const layer = Layer.effect(ElectronSafeStorage, make);
