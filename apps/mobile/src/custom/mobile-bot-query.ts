import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";

export const botQueryError = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

export const emptyBotQuery = Atom.make(AsyncResult.initial<never, never>(false));

export function makeMobileBotQuery<T>(load: (signal: AbortSignal) => Promise<T>) {
  return Atom.make(Effect.tryPromise({ try: load, catch: botQueryError }));
}
