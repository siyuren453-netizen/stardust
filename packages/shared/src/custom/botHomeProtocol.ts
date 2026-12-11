import type {
  BotBackgroundRunRecord,
  BotHomeSnapshot,
  BotHomeSummary,
  BotImportPreviewPlan,
  BotImportSource,
  BotRunPage,
} from "./orcaBotTypes.ts";

const base = "/api/custom/bots";
export const botHomePath = (id: string) => `${base}/${encodeURIComponent(id)}`;
export const botAvatarPath = (id: string) => `${botHomePath(id)}/avatar`;

export type BotRequestMethod = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

export function readBotResponse<T>(
  payload: unknown,
  ok: boolean,
  errorMessage: (error: unknown) => string,
): T {
  if (!ok || !payload || typeof payload !== "object" || !("ok" in payload) || payload.ok !== true) {
    const error =
      payload && typeof payload === "object" && "error" in payload ? payload.error : undefined;
    throw new Error(errorMessage(error));
  }
  return payload as T;
}

export function createBotHomeProtocol<HomeUpdate, Item, Thread extends string, Removed>(
  request: <T>(
    path: string,
    method: BotRequestMethod,
    body?: unknown,
    signal?: AbortSignal,
  ) => Promise<T>,
) {
  const home = async (
    path: string,
    method: BotRequestMethod,
    body?: unknown,
    signal?: AbortSignal,
  ) => (await request<{ bot: BotHomeSnapshot }>(path, method, body, signal)).bot;
  return {
    list: async (signal?: AbortSignal) =>
      (await request<{ bots: BotHomeSummary[] }>(base, "GET", undefined, signal)).bots,
    get: (id: string, signal?: AbortSignal) => home(botHomePath(id), "GET", undefined, signal),
    runs: (id: string, signal?: AbortSignal) =>
      request<BotRunPage>(`${botHomePath(id)}/runs`, "GET", undefined, signal),
    triggerRun: async (id: string, trigger: "tidy" | "look_around") =>
      (
        await request<{ run: BotBackgroundRunRecord }>(`${botHomePath(id)}/runs`, "POST", {
          action: "trigger",
          trigger,
        })
      ).run,
    byThread: async (id: Thread, signal?: AbortSignal) =>
      (
        await request<{ bot: BotHomeSnapshot | null }>(
          `${base}/by-thread/${encodeURIComponent(id)}`,
          "GET",
          undefined,
          signal,
        )
      ).bot,
    save: (id: string, input: HomeUpdate) => home(botHomePath(id), "PUT", input),
    remove: (id: string) => request<Removed>(botHomePath(id), "DELETE"),
    soul: (id: string, content: string) => home(`${botHomePath(id)}/soul`, "PUT", { content }),
    memory: (id: string, input: { content: string } | { fact: string }) =>
      home(`${botHomePath(id)}/memory`, "PUT", input),
    forget: (id: string, input: { fact: string } | { keyword: string }) =>
      home(`${botHomePath(id)}/memory/forget`, "POST", input),
    topic: (id: string, topic: string, content: string | null) =>
      home(
        `${botHomePath(id)}/memory/topics/${encodeURIComponent(topic)}`,
        content === null ? "DELETE" : "PUT",
        content === null ? undefined : { content },
      ),
    skill: (id: string, name: string, content: string | null) =>
      home(
        `${botHomePath(id)}/skills/${encodeURIComponent(name)}`,
        content === null ? "DELETE" : "PUT",
        content === null ? undefined : { content },
      ),
    createItem: (id: string, input: Item & { title: string }) =>
      home(`${botHomePath(id)}/items`, "POST", input),
    updateItem: (id: string, itemId: string, input: Item) =>
      home(`${botHomePath(id)}/items/${encodeURIComponent(itemId)}`, "PATCH", input),
    removeItem: (id: string, itemId: string) =>
      home(`${botHomePath(id)}/items/${encodeURIComponent(itemId)}`, "DELETE"),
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
