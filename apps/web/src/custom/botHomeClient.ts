import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type {
  BotAvatar,
  BotBackgroundRunRecord,
  BotHomeSnapshot,
  BotHomeSummary,
  BotImportPreviewPlan,
  BotImportSource,
  BotItem,
  BotRunPage,
} from "@t3tools/shared/custom/orca-bot-types";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { consumeCustomEvents } from "./customEventsClient";
import { fetchWebCustomApi } from "./customHttpClient";

const base = "/api/custom/bots";
const pathFor = (id: string) => `${base}/${encodeURIComponent(id)}`;
type HomeUpdate = { name?: string; threadId?: string; avatar?: BotAvatar; templateId?: string };
type ItemUpdate = Partial<
  Pick<BotItem, "title" | "status" | "details" | "assignee" | "threadId">
> & {
  comment?: { text: string; kind: "comment" | "decision" };
};

export function botHomeClient(environmentId: EnvironmentId) {
  const request = async <T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal) => {
    const response = await fetchWebCustomApi(path, {
      environmentId,
      method,
      ...(signal === undefined ? {} : { signal }),
      ...(body instanceof Blob
        ? { body, headers: { "Content-Type": body.type } }
        : body === undefined
          ? {}
          : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    });
    const payload = await response.json();
    if (!response.ok || payload.ok !== true)
      throw new Error(String(payload.error ?? response.status));
    return payload as T;
  };
  const home = async (path: string, method: string, body?: unknown, signal?: AbortSignal) =>
    (await request<{ bot: BotHomeSnapshot }>(path, method, body, signal)).bot;
  return {
    list: async (signal?: AbortSignal) =>
      (await request<{ bots: BotHomeSummary[] }>(base, "GET", undefined, signal)).bots,
    get: (id: string, signal?: AbortSignal) => home(pathFor(id), "GET", undefined, signal),
    runs: (id: string, signal?: AbortSignal) =>
      request<BotRunPage>(`${pathFor(id)}/runs`, "GET", undefined, signal),
    triggerRun: async (id: string, trigger: "tidy" | "look_around") =>
      (
        await request<{ run: BotBackgroundRunRecord }>(`${pathFor(id)}/runs`, "POST", {
          action: "trigger",
          trigger,
        })
      ).run,
    byThread: async (id: ThreadId, signal?: AbortSignal) =>
      (
        await request<{ bot: BotHomeSnapshot | null }>(
          `${base}/by-thread/${encodeURIComponent(id)}`,
          "GET",
          undefined,
          signal,
        )
      ).bot,
    save: (id: string, input: HomeUpdate) => home(pathFor(id), "PUT", input),
    remove: (id: string) => request(pathFor(id), "DELETE"),
    soul: (id: string, content: string) => home(`${pathFor(id)}/soul`, "PUT", { content }),
    memory: (id: string, input: { content: string } | { fact: string }) =>
      home(`${pathFor(id)}/memory`, "PUT", input),
    forget: (id: string, input: { fact: string } | { keyword: string }) =>
      home(`${pathFor(id)}/memory/forget`, "POST", input),
    topic: (id: string, topic: string, content: string | null) =>
      home(
        `${pathFor(id)}/memory/topics/${encodeURIComponent(topic)}`,
        content === null ? "DELETE" : "PUT",
        content === null ? undefined : { content },
      ),
    skill: (id: string, name: string, content: string | null) =>
      home(
        `${pathFor(id)}/skills/${encodeURIComponent(name)}`,
        content === null ? "DELETE" : "PUT",
        content === null ? undefined : { content },
      ),
    avatar: async (id: string, signal: AbortSignal) => {
      const response = await fetchWebCustomApi(`${pathFor(id)}/avatar`, { environmentId, signal });
      if (!response.ok) throw new Error(String(response.status));
      return response.blob();
    },
    upload: (id: string, image: Blob) => home(`${pathFor(id)}/avatar`, "POST", image),
    createItem: (id: string, input: ItemUpdate & { title: string }) =>
      home(`${pathFor(id)}/items`, "POST", input),
    updateItem: (id: string, itemId: string, input: ItemUpdate) =>
      home(`${pathFor(id)}/items/${encodeURIComponent(itemId)}`, "PATCH", input),
    removeItem: (id: string, itemId: string) =>
      home(`${pathFor(id)}/items/${encodeURIComponent(itemId)}`, "DELETE"),
    sources: async (signal?: AbortSignal) =>
      (
        await request<{ sources: BotImportSource[] }>(
          `${base}/import/sources`,
          "GET",
          undefined,
          signal,
        )
      ).sources,
    preview: async (sourcePath: string) =>
      (
        await request<{ preview: BotImportPreviewPlan }>(`${base}/import/preview`, "POST", {
          sourcePath,
        })
      ).preview,
    import: (
      input: HomeUpdate & {
        sourcePath: string;
        includeSoul?: boolean;
        includeMemory?: boolean;
        includeSkills?: boolean;
      },
    ) => home(`${base}/import/execute`, "POST", input),
  };
}

type BotQueryResult<T> = { data?: T; error?: string };
const inactiveBotQuery = Atom.make(undefined);

function botQuery<T>(environmentId: EnvironmentId, load: (signal: AbortSignal) => Promise<T>) {
  return Atom.make((get): BotQueryResult<T> | undefined => {
    let session: AbortController | undefined;
    let request: AbortController | undefined;
    const stop = () => {
      session?.abort();
      request?.abort();
    };
    const syncVisibility = () => {
      stop();
      if (document.visibilityState === "hidden") return;
      session = new AbortController();
      const refresh = () => {
        request?.abort();
        request = new AbortController();
        const { signal } = request;
        void load(signal).then(
          (data) => {
            if (!signal.aborted) get.setSelf({ data });
          },
          (error: unknown) => {
            if (!signal.aborted)
              get.setSelf({
                ...Option.getOrUndefined(get.self<BotQueryResult<T> | undefined>()),
                error: String(error),
              });
          },
        );
      };
      refresh();
      void consumeCustomEvents({
        environmentId,
        topic: "bots",
        signal: session.signal,
        onOpen: refresh,
        onMessage: (_payload, event) => {
          if (event !== "snapshot") refresh();
        },
      }).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();
    get.addFinalizer(() => {
      document.removeEventListener("visibilitychange", syncVisibility);
      stop();
    });
    return undefined;
  }).pipe(Atom.setIdleTTL(0));
}

const botHomesQuery = Atom.family((environmentId: EnvironmentId) =>
  botQuery(environmentId, (signal) => botHomeClient(environmentId).list(signal)),
);

const botHomeByThreadQuery = Atom.family((key: string) => {
  const [environmentId, id]: [EnvironmentId, ThreadId] = JSON.parse(key);
  return botQuery(environmentId, (signal) => botHomeClient(environmentId).byThread(id, signal));
});

const botRunsQuery = Atom.family((key: string) => {
  const [environmentId, id]: [EnvironmentId, string] = JSON.parse(key);
  return botQuery(environmentId, (signal) => botHomeClient(environmentId).runs(id, signal));
});

export function useBotRuns(environmentId: EnvironmentId, id: string | undefined) {
  return useAtomValue(id ? botRunsQuery(JSON.stringify([environmentId, id])) : inactiveBotQuery);
}

export function useBotHomes(environmentId: EnvironmentId | null | undefined) {
  return useAtomValue(environmentId ? botHomesQuery(environmentId) : inactiveBotQuery);
}

export function useBotHomeByThread(
  environmentId: EnvironmentId | null | undefined,
  id: ThreadId | null,
) {
  return useAtomValue(
    environmentId && id !== null
      ? botHomeByThreadQuery(JSON.stringify([environmentId, id]))
      : inactiveBotQuery,
  );
}

const botAvatarQuery = Atom.family((key: string) => {
  const [environmentId, id]: [EnvironmentId, string] = JSON.parse(key);
  return Atom.make((get): string | undefined => {
    const controller = new AbortController();
    let url: string | undefined;
    void botHomeClient(environmentId)
      .avatar(id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        get.setSelf(url);
      })
      .catch(() => undefined);
    get.addFinalizer(() => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    });
    return undefined;
  }).pipe(Atom.setIdleTTL(0));
});

export function useBotAvatarUrl(
  environmentId: EnvironmentId | null | undefined,
  bot:
    | {
        readonly id: string | undefined;
        readonly avatar?: string | undefined;
        readonly updatedAt?: string;
      }
    | null
    | undefined,
) {
  return useAtomValue(
    environmentId && bot?.avatar === "custom" && bot.id
      ? botAvatarQuery(JSON.stringify([environmentId, bot.id, bot.updatedAt]))
      : inactiveBotQuery,
  );
}
