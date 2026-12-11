export const MAX_CONCURRENT_THOUGHT_TRANSLATIONS = 3;

export function createAbortError(): Error {
  return Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

export function createThoughtTranslationQueue() {
  const queued: Array<() => void> = [];
  let active = 0;

  return function enqueue<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(createAbortError());
    return new Promise<T>((resolve, reject) => {
      function cancel() {
        const index = queued.indexOf(start);
        if (index !== -1) queued.splice(index, 1);
        reject(createAbortError());
      }

      function start() {
        signal?.removeEventListener("abort", cancel);
        active += 1;
        void Promise.resolve()
          .then(() => {
            if (signal?.aborted) throw createAbortError();
            return run();
          })
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            queued.shift()?.();
          });
      }

      if (active < MAX_CONCURRENT_THOUGHT_TRANSLATIONS) {
        start();
      } else {
        queued.push(start);
        signal?.addEventListener("abort", cancel, { once: true });
      }
    });
  };
}

interface RequestEntry<T> {
  readonly controller: AbortController;
  readonly promise: Promise<T>;
  waiters: number;
}

export function createThoughtTranslationRequests<T>(enqueue = createThoughtTranslationQueue()) {
  const current = new Map<string, RequestEntry<T>>();
  const running = new Set<RequestEntry<T>>();

  return {
    run(input: {
      key: string;
      signal: AbortSignal | undefined;
      replace?: boolean | undefined;
      request: (signal: AbortSignal) => Promise<T>;
      onResult?: (result: T) => void;
    }): Promise<T> {
      const { key, signal } = input;
      if (signal?.aborted) return Promise.reject(createAbortError());
      let entry = input.replace ? undefined : current.get(key);
      if (!entry) {
        const controller = new AbortController();
        const promise = enqueue(controller.signal, input.request.bind(undefined, controller.signal))
          .then((result) => {
            if (current.get(key) === created && !controller.signal.aborted)
              input.onResult?.(result);
            return result;
          })
          .finally(() => {
            if (current.get(key) === created) current.delete(key);
            running.delete(created);
          });
        const created: RequestEntry<T> = { controller, promise, waiters: 0 };
        current.set(key, created);
        running.add(created);
        entry = created;
      }

      const request = entry;
      request.waiters += 1;
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        function detach() {
          if (settled) return false;
          settled = true;
          signal?.removeEventListener("abort", cancel);
          request.waiters -= 1;
          return true;
        }
        function cancel() {
          if (!detach()) return;
          if (request.waiters === 0) {
            if (current.get(key) === request) current.delete(key);
            request.controller.abort(signal?.reason);
          }
          reject(createAbortError());
        }
        signal?.addEventListener("abort", cancel, { once: true });
        void request.promise.then(
          (result) => {
            if (detach()) resolve(result);
          },
          (error) => {
            if (detach()) reject(error);
          },
        );
      });
    },
    clear(abort: boolean) {
      current.clear();
      if (abort) {
        for (const entry of running) entry.controller.abort();
      }
    },
  };
}
