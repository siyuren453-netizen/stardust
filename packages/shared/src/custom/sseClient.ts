// @effect-diagnostics globalTimers:off globalDate:off -- Event streams use the host clock and AbortSignal to coordinate idle timeouts and reconnects.
export interface SseFrame {
  readonly event: string;
  readonly data: string;
  readonly id?: string | undefined;
}

function parseFrame(
  lines: readonly string[],
  defaultEvent: string,
  requireData = false,
): SseFrame | undefined {
  let event = defaultEvent;
  let id: string | undefined;
  const data: string[] = [];
  for (const line of lines) {
    if (line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value.trim() || defaultEvent;
    if (field === "data") data.push(value);
    if (field === "id") id = value;
  }
  if (data.length || (!requireData && event !== defaultEvent)) {
    return { event, data: data.join("\n"), ...(id !== undefined ? { id } : {}) };
  }
}

export function parseSseFrames(
  chunk: string,
  carry = "",
  requireData = false,
): { readonly events: readonly SseFrame[]; readonly rest: string } {
  const blocks = (carry + chunk).replace(/\r\n?/g, "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  return {
    events: blocks.flatMap((block) => parseFrame(block.split("\n"), "message", requireData) ?? []),
    rest,
  };
}

export function createIncrementalSseFrameParser(
  onFrame: (event: string, data: string) => void,
  isAborted: () => boolean = () => false,
  options?: { readonly allowLoneCarriageReturn?: boolean },
) {
  const lines: string[] = [];
  const fragments: string[] = [];
  const defaultEvent = options?.allowLoneCarriageReturn ? "message" : "";
  let pendingCr = false;

  function endLine() {
    if (fragments.length) {
      lines.push(fragments.join(""));
      fragments.length = 0;
    } else {
      const frame = parseFrame(lines, defaultEvent);
      lines.length = 0;
      if (frame) onFrame(frame.event, frame.data);
    }
  }

  return {
    push(chunk: string): void {
      if (!chunk || isAborted()) return;
      let start = 0;
      if (pendingCr) {
        pendingCr = false;
        if (chunk.startsWith("\n")) {
          endLine();
          start = 1;
        } else if (options?.allowLoneCarriageReturn) {
          endLine();
        } else {
          fragments.push("\r");
        }
      }
      const newlines = options?.allowLoneCarriageReturn ? /\r\n?|\n/g : /\r?\n/g;
      newlines.lastIndex = start;
      for (let match = newlines.exec(chunk); match && !isAborted(); match = newlines.exec(chunk)) {
        if (match.index > start) fragments.push(chunk.slice(start, match.index));
        start = newlines.lastIndex;
        if (match[0] === "\r" && start === chunk.length) {
          pendingCr = true;
        } else {
          endLine();
        }
      }
      if (isAborted() || start === chunk.length) return;
      pendingCr = chunk.endsWith("\r");
      const fragment = chunk.slice(start, pendingCr ? -1 : undefined);
      if (fragment) fragments.push(fragment);
    },
    finish(): void {
      if (pendingCr && options?.allowLoneCarriageReturn && !isAborted()) {
        pendingCr = false;
        endLine();
      }
    },
  };
}

interface SseBody {
  getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
    cancel(): Promise<unknown>;
    releaseLock(): void;
  };
  cancel(): Promise<unknown>;
}

interface SseResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly body: SseBody | null;
  readonly headers: { get(name: string): string | null };
}

// @effect-diagnostics-next-line extendsNativeError:off -- Native fetch adapters inspect the HTTP status on the rejected promise.
export class SseStatusError extends Error {
  readonly status: number;
  constructor(status: number, message = `HTTP ${status}`) {
    super(message);
    this.status = status;
  }
}

export async function consumeSseStream(input: {
  readonly signal: AbortSignal;
  readonly open: (signal: AbortSignal) => Promise<SseResponse>;
  readonly onFrame: (event: string, data: string) => void;
  readonly onOpen?: () => void;
  readonly requireEventStream?: boolean;
  readonly allowLoneCarriageReturn?: boolean;
}): Promise<number> {
  if (input.signal.aborted) return 0;
  const controller = new AbortController();
  const stop = () => controller.abort();
  input.signal.addEventListener("abort", stop, { once: true });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const resetDeadline = () => {
    clearTimeout(deadline);
    deadline = setTimeout(stop, 45_000);
  };
  resetDeadline();
  try {
    const response = await input.open(controller.signal);
    const body = response.body;
    if (!response.ok || controller.signal.aborted) {
      void body?.cancel?.().catch(() => undefined);
      return response.status;
    }
    if (
      !body?.getReader ||
      (input.requireEventStream &&
        !response.headers.get("content-type")?.includes("text/event-stream"))
    ) {
      void body?.cancel?.().catch(() => undefined);
      if (input.requireEventStream) throw new SseStatusError(415, "Streaming unavailable");
      return response.status;
    }
    const reader = body.getReader();
    const cancelReader = () => {
      void reader.cancel().catch(() => undefined);
    };
    controller.signal.addEventListener("abort", cancelReader, { once: true });
    const decoder = new TextDecoder();
    const parser = createIncrementalSseFrameParser(input.onFrame, () => controller.signal.aborted, {
      allowLoneCarriageReturn: input.allowLoneCarriageReturn ?? false,
    });
    try {
      resetDeadline();
      input.onOpen?.();
      while (!controller.signal.aborted) {
        const chunk = await reader.read();
        if (controller.signal.aborted) break;
        if (chunk.done) {
          parser.finish();
          break;
        }
        if (!chunk.value?.byteLength) continue;
        resetDeadline();
        parser.push(decoder.decode(chunk.value, { stream: true }));
      }
    } finally {
      controller.signal.removeEventListener("abort", cancelReader);
      if (!controller.signal.aborted) cancelReader();
      reader.releaseLock();
    }
    return response.status;
  } finally {
    clearTimeout(deadline);
    input.signal.removeEventListener("abort", stop);
  }
}

export function scheduleSseWork(signal: AbortSignal, delay: number, run: () => void) {
  if (signal.aborted) return;
  const cancel = () => clearTimeout(timer);
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", cancel);
    run();
  }, delay);
  signal.addEventListener("abort", cancel, { once: true });
}

export interface SseSelection<Topic, Message, Listener> {
  readonly signal: AbortSignal;
  readonly listeners: ReadonlyMap<Topic, ReadonlySet<Listener>>;
  readonly opened: () => void;
  readonly markHealthy: () => void;
  readonly deliver: (topic: Topic, message: Message) => void;
  readonly stop: (error: unknown) => void;
}

export function createSseClient<Connection, Key, Topic extends string, Message, Listener>(options: {
  readonly key: (connection: Connection) => Key;
  readonly orderTopics: (topics: Iterable<Topic>) => Topic[];
  readonly active: () => boolean;
  readonly onActiveChange: (listener: () => void) => () => void;
  readonly initialRetryMs: number;
  readonly retainLatestOnRestart?: boolean;
  readonly connect:
    | ((
        connection: Connection,
        topics: Topic[],
        selection: SseSelection<Topic, Message, Listener>,
      ) => Promise<void>)
    | null;
  readonly fallback?: (selection: SseSelection<Topic, Message, Listener>) => void;
  readonly classifyFailure: (error: unknown) => "retry" | "stop" | "legacy";
  readonly onOpen?: (listener: Listener) => void;
  readonly onMessage: (listener: Listener, message: Message, signal: AbortSignal) => void;
  readonly onFailure?: (listener: Listener, error: unknown) => void;
  readonly onLegacy?: (listener: Listener) => void;
  readonly onReconnect?: (listener: Listener) => void;
}) {
  const hosts = new Map<Key, ReturnType<typeof createHost>>();
  const legacyHosts = new Map<Key, number>();

  function legacyRemaining(key: Key): number {
    const expires = legacyHosts.get(key);
    if (expires === undefined) return 0;
    const remaining = expires - Date.now();
    if (remaining <= 0) legacyHosts.delete(key);
    return Math.max(0, remaining);
  }

  function createHost(connection: Connection, key: Key) {
    const listeners = new Map<Topic, Set<Listener>>();
    const latest = new Map<Topic, Message>();
    let controller = new AbortController();
    let selected: Topic[] = [];
    let scheduled = false;
    let open = false;
    let failure: { error: unknown } | undefined;

    const notify = (callback: ((listener: Listener) => void) | undefined) => {
      if (!callback) return;
      for (const group of listeners.values()) {
        for (const listener of group) callback(listener);
      }
    };

    function restart() {
      scheduled = false;
      const topics = options.active() ? options.orderTopics(listeners.keys()) : [];
      if (
        topics.length === selected.length &&
        topics.every((topic, index) => topic === selected[index])
      )
        return;
      selected = topics;
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      open = false;
      if (!options.retainLatestOnRestart) latest.clear();
      else
        for (const topic of latest.keys()) {
          if (!listeners.has(topic)) latest.delete(topic);
        }
      if (!topics.length || failure) return;

      let delay = options.initialRetryMs;
      const selection: SseSelection<Topic, Message, Listener> = {
        signal,
        listeners,
        opened() {
          if (signal.aborted) return;
          open = true;
          legacyHosts.delete(key);
          notify(options.onOpen);
        },
        markHealthy() {
          delay = options.initialRetryMs;
        },
        deliver(topic, message) {
          if (signal.aborted) return;
          const group = listeners.get(topic);
          if (!group) return;
          latest.set(topic, message);
          for (const listener of group) options.onMessage(listener, message, signal);
        },
        stop(error) {
          if (signal.aborted) return;
          failure = { error };
          controller.abort();
          notify((listener) => options.onFailure?.(listener, error));
        },
      };

      function fallback(remaining: number) {
        if (!options.fallback) {
          notify(options.onLegacy);
          return;
        }
        options.fallback(selection);
        if (remaining > 0) {
          scheduleSseWork(signal, remaining, () => {
            selected = [];
            restart();
          });
        }
      }

      const remaining = legacyRemaining(key);
      const connect = options.connect;
      if (!connect || remaining > 0) {
        fallback(remaining);
        return;
      }

      async function attempt() {
        if (signal.aborted || !connect) return;
        try {
          await connect(connection, topics, selection);
        } catch (error) {
          if (signal.aborted) return;
          switch (options.classifyFailure(error)) {
            case "stop":
              selection.stop(error);
              return;
            case "legacy":
              legacyHosts.set(key, Date.now() + 60_000);
              fallback(legacyRemaining(key));
              return;
            case "retry":
              notify((listener) => options.onFailure?.(listener, error));
          }
        }
        if (signal.aborted) return;
        open = false;
        if (!options.retainLatestOnRestart) latest.clear();
        notify(options.onReconnect);
        scheduleSseWork(signal, delay, () => void attempt());
        delay = Math.min(30_000, delay * 2);
      }
      void attempt();
    }

    const stopWatching = options.onActiveChange(restart);
    function schedule() {
      if (scheduled || failure) return;
      scheduled = true;
      queueMicrotask(() => {
        if (scheduled) restart();
      });
    }

    return (topic: Topic, listener: Listener) => {
      let group = listeners.get(topic);
      if (!group) {
        group = new Set();
        listeners.set(topic, group);
        schedule();
      }
      group.add(listener);
      if (failure) {
        options.onFailure?.(listener, failure.error);
      } else if (options.active()) {
        if (open && selected.includes(topic)) options.onOpen?.(listener);
        const message = latest.get(topic);
        if (message !== undefined && group.has(listener))
          options.onMessage(listener, message, controller.signal);
      }

      return () => {
        if (!group.delete(listener) || group.size) return;
        listeners.delete(topic);
        if (listeners.size) {
          schedule();
        } else {
          scheduled = false;
          controller.abort();
          stopWatching();
          hosts.delete(key);
        }
      };
    };
  }

  return (connection: Connection, topic: Topic, listener: Listener) => {
    const key = options.key(connection);
    if (!options.fallback && legacyRemaining(key) > 0) {
      queueMicrotask(() => options.onLegacy?.(listener));
      return () => {};
    }
    let host = hosts.get(key);
    if (!host) {
      host = createHost(connection, key);
      hosts.set(key, host);
    }
    return host(topic, listener);
  };
}
