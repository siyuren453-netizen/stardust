import type {
  BotAvatar,
  BotBackgroundRunRecord,
  BotHomeSnapshot,
  BotHomeSummary,
  BotImportPreviewPlan,
  BotImportSource,
  BotItem,
  BotItemComment,
  BotRunPage,
} from "@t3tools/shared/custom/orca-bot-types";
import { subscribeCustomEvents } from "./customEventsClient";
import {
  fetchCustomApi,
  prepareMobileCustomRequest,
  type CustomServerConnection,
} from "./customHttp";

type HomeUpdate = Partial<{
  name: string;
  threadId: string | null;
  avatar: BotAvatar;
  templateId: string | null;
}>;
type ItemUpdate = Partial<
  Pick<BotItem, "title" | "status" | "details" | "assignee" | "threadId">
> & {
  comment?: Pick<BotItemComment, "text" | "kind">;
};
type ImportOptions = HomeUpdate & {
  sourcePath: string;
  includeSoul?: boolean;
  includeMemory?: boolean;
  includeSkills?: boolean;
};

const base = "/api/custom/bots";
const segment = encodeURIComponent;
const homePath = (id: string) => `/${segment(id)}`;

export function botHomeClient(connection: CustomServerConnection) {
  async function request<T>(
    path: string,
    method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE" = "GET",
    body?: object,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetchCustomApi({
      connection,
      pathname: base + path,
      method,
      signal,
      includeJsonContentType: body !== undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.ok !== true) {
      throw new Error(
        typeof payload?.error === "string" ? payload.error : `HTTP ${response.status}`,
      );
    }
    return payload as T;
  }

  const saved = async (path: string, method: "PUT" | "POST" | "PATCH" | "DELETE", body?: object) =>
    (await request<{ bot: BotHomeSnapshot }>(path, method, body)).bot;
  const list = async (signal?: AbortSignal) =>
    (await request<{ bots: BotHomeSummary[] }>("", "GET", undefined, signal)).bots;
  const byThread = async (threadId: string, signal?: AbortSignal) =>
    (
      await request<{ bot: BotHomeSnapshot | null }>(
        `/by-thread/${segment(threadId)}`,
        "GET",
        undefined,
        signal,
      )
    ).bot;
  const namedEntry = (id: string, path: string, content: string | null) =>
    saved(
      homePath(id) + path,
      content === null ? "DELETE" : "PUT",
      content === null ? undefined : { content },
    );
  const runs = (id: string, signal?: AbortSignal) =>
    request<BotRunPage>(homePath(id) + "/runs", "GET", undefined, signal);

  return {
    list,
    byThread,
    triggerRun: async (id: string, trigger: "tidy" | "look_around") =>
      (
        await request<{ run: BotBackgroundRunRecord }>(homePath(id) + "/runs", "POST", {
          action: "trigger",
          trigger,
        })
      ).run,
    watchRuns: (
      id: string,
      receive: (page: BotRunPage) => void,
      onError: (error: unknown) => void,
    ) => {
      let pending: AbortController | undefined;
      const refresh = () => {
        pending?.abort();
        const controller = new AbortController();
        pending = controller;
        void runs(id, controller.signal).then(
          (page) => {
            if (!controller.signal.aborted) receive(page);
          },
          (error: unknown) => {
            if (!controller.signal.aborted) onError(error);
          },
        );
      };
      const release = subscribeCustomEvents(connection, "bots", {
        poll: list,
        interval: () => 30_000,
        receive: refresh,
        onError,
      });
      refresh();
      return () => {
        release();
        pending?.abort();
      };
    },
    get: async (id: string, signal?: AbortSignal) =>
      (await request<{ bot: BotHomeSnapshot }>(homePath(id), "GET", undefined, signal)).bot,
    save: (id: string, update: HomeUpdate) => saved(homePath(id), "PUT", update),
    remove: (id: string) => request<{ ok: true }>(homePath(id), "DELETE"),
    soul: (id: string, content: string) => saved(homePath(id) + "/soul", "PUT", { content }),
    memory: (id: string, update: { content: string } | { fact: string }) =>
      saved(homePath(id) + "/memory", "PUT", update),
    forget: (id: string, update: { fact: string } | { keyword: string }) =>
      saved(homePath(id) + "/memory/forget", "POST", update),
    topic: (id: string, name: string, content: string | null) =>
      namedEntry(id, `/memory/topics/${segment(name)}`, content),
    skill: (id: string, name: string, content: string | null) =>
      namedEntry(id, `/skills/${segment(name)}`, content),
    uploadAvatar: async (id: string, body: BodyInit, mime: string) => {
      const response = await fetchCustomApi({
        connection,
        pathname: base + homePath(id) + "/avatar",
        method: "POST",
        body,
        headers: { "Content-Type": mime },
      });
      const payload = await response.json();
      if (!response.ok || payload.ok !== true)
        throw new Error(payload.error ?? `HTTP ${response.status}`);
      return payload.bot as BotHomeSnapshot;
    },
    avatarSource: async (id: string, revision: string) => {
      const { url, headers } = await prepareMobileCustomRequest(
        connection,
        base + homePath(id) + "/avatar?v=" + segment(revision),
      );
      return { uri: url, headers };
    },
    createItem: (id: string, item: ItemUpdate & { title: string }) =>
      saved(homePath(id) + "/items", "POST", item),
    updateItem: (id: string, itemId: string, update: ItemUpdate) =>
      saved(homePath(id) + `/items/${segment(itemId)}`, "PATCH", update),
    removeItem: (id: string, itemId: string) =>
      saved(homePath(id) + `/items/${segment(itemId)}`, "DELETE"),
    sources: async (signal?: AbortSignal) =>
      (await request<{ sources: BotImportSource[] }>("/import/sources", "GET", undefined, signal))
        .sources,
    preview: async (sourcePath: string) =>
      (await request<{ preview: BotImportPreviewPlan }>("/import/preview", "POST", { sourcePath }))
        .preview,
    import: (options: ImportOptions) => saved("/import/execute", "POST", options),
    watch: (
      receive: (bots: readonly BotHomeSummary[]) => void,
      onError?: (error: unknown) => void,
    ) => {
      const initial = new AbortController();
      let closed = false;
      const release = subscribeCustomEvents(connection, "bots", {
        poll: list,
        interval: () => 30_000,
        refreshOnEvent: () => true,
        receive: (payload) => {
          if (closed || !Array.isArray(payload)) return;
          initial.abort();
          receive(payload as BotHomeSummary[]);
        },
        onError: (error) => {
          if (!closed) onError?.(error);
        },
      });
      void list(initial.signal)
        .then((bots) => {
          if (!initial.signal.aborted) receive(bots);
        })
        .catch((error: unknown) => {
          if (!initial.signal.aborted) onError?.(error);
        });
      return () => {
        closed = true;
        initial.abort();
        release();
      };
    },
  };
}

export type BotHomeClient = ReturnType<typeof botHomeClient>;
