const MAX_CONCURRENT_THOUGHT_TRANSLATIONS = 4;

const TITLE_TRANSLATION_TIMEOUT_MS = 30_000;
const MIN_THOUGHT_TRANSLATION_TIMEOUT_MS = 60_000;
const MAX_THOUGHT_TRANSLATION_TIMEOUT_MS = 120_000;
const CHARS_PER_THOUGHT_CHUNK_ESTIMATE = 2_000;
const MS_PER_THOUGHT_CHUNK_BUDGET = 20_000;

interface QueuedTranslationTask {
  readonly signal: AbortSignal | undefined;
  readonly run: () => Promise<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason?: unknown) => void;
  readonly cleanupAbort: () => void;
}

let activeCount = 0;
const pendingQueue: QueuedTranslationTask[] = [];

export function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

export function resolveThoughtTranslationTimeoutMs(
  kind: "thought" | "title",
  textLength: number,
): number {
  if (kind === "title") {
    return TITLE_TRANSLATION_TIMEOUT_MS;
  }
  const chunkEstimate = Math.max(1, Math.ceil(textLength / CHARS_PER_THOUGHT_CHUNK_ESTIMATE));
  return Math.min(
    MAX_THOUGHT_TRANSLATION_TIMEOUT_MS,
    Math.max(MIN_THOUGHT_TRANSLATION_TIMEOUT_MS, chunkEstimate * MS_PER_THOUGHT_CHUNK_BUDGET),
  );
}

function drainQueue(): void {
  while (activeCount < MAX_CONCURRENT_THOUGHT_TRANSLATIONS && pendingQueue.length > 0) {
    const next = pendingQueue.shift();
    if (!next) {
      return;
    }
    next.cleanupAbort();
    if (next.signal?.aborted) {
      next.reject(createAbortError());
      continue;
    }
    activeCount += 1;
    void next
      .run()
      .then(next.resolve, next.reject)
      .finally(() => {
        activeCount = Math.max(0, activeCount - 1);
        drainQueue();
      });
  }
}

export function enqueueThoughtTranslation<T>(
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      const index = pendingQueue.indexOf(task);
      if (index !== -1) {
        pendingQueue.splice(index, 1);
      }
      reject(createAbortError());
    };

    const cleanupAbort = () => {
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    const task: QueuedTranslationTask = {
      signal,
      run,
      resolve: (value) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(value as T);
      },
      reject: (reason) => {
        if (settled) {
          return;
        }
        settled = true;
        reject(reason);
      },
      cleanupAbort,
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    pendingQueue.push(task);
    drainQueue();
  });
}

export function resetThoughtTranslationQueueForTests(): void {
  activeCount = 0;
  while (pendingQueue.length > 0) {
    const task = pendingQueue.shift();
    task?.cleanupAbort();
  }
}
