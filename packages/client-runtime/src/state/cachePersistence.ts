import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";

// Do not debounce upstream: its consumer can retain an older snapshot during a save.
export const runCachePersistence = Effect.fnUntraced(function* <A, E, R>(
  queue: Queue.Queue<A>,
  persist: (value: A) => Effect.Effect<void, E, R>,
) {
  let next = yield* Queue.take(queue);
  yield* Effect.sleep("500 millis");
  while (true) {
    const latest = yield* Queue.poll(queue);
    if (Option.isNone(latest)) break;
    next = latest.value;
  }
  while (true) {
    yield* persist(next);
    yield* Effect.sleep("10 seconds");
    next = yield* Queue.take(queue);
  }
});
