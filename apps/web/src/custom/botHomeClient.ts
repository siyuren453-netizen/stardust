import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { BotAvatar, BotHomeSnapshot, BotItem } from "@t3tools/shared/custom/orca-bot-types";
import {
  botAvatarPath,
  createBotHomeProtocol,
  readBotResponse,
} from "@t3tools/shared/custom/bot-home-protocol";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { consumeCustomEvents } from "./customEventsClient";
import { fetchWebCustomApi } from "./customHttpClient";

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
    return readBotResponse<T>(await response.json(), response.ok, (error) =>
      String(error ?? response.status),
    );
  };
  const protocol = createBotHomeProtocol<HomeUpdate, ItemUpdate, ThreadId, unknown>(request);
  return {
    ...protocol,
    avatar: async (id: string, signal: AbortSignal) => {
      const response = await fetchWebCustomApi(botAvatarPath(id), { environmentId, signal });
      if (!response.ok) throw new Error(String(response.status));
      return response.blob();
    },
    upload: async (id: string, image: Blob) =>
      (await request<{ bot: BotHomeSnapshot }>(botAvatarPath(id), "POST", image)).bot,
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
