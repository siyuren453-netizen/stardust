import { createThoughtTranslationQueue } from "@t3tools/shared/custom/thought-translate-queue";

export { createAbortError } from "@t3tools/shared/custom/thought-translate-queue";

let enqueue = createThoughtTranslationQueue();

export function enqueueThoughtTranslation<T>(
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
): Promise<T> {
  return enqueue(signal, run);
}

export function resetThoughtTranslationQueueForTests(): void {
  enqueue = createThoughtTranslationQueue();
}

const TITLE_TRANSLATION_TIMEOUT_MS = 30_000;
const MIN_THOUGHT_TRANSLATION_TIMEOUT_MS = 60_000;
const MAX_THOUGHT_TRANSLATION_TIMEOUT_MS = 120_000;
const CHARS_PER_THOUGHT_CHUNK_ESTIMATE = 2_000;
const MS_PER_THOUGHT_CHUNK_BUDGET = 20_000;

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
