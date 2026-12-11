import type {
  BotAvatar,
  BotHomeSnapshot,
  BotHomeSummary,
  BotItem,
  BotItemComment,
  BotRunPage,
} from "@t3tools/shared/custom/orca-bot-types";
import {
  botAvatarPath,
  createBotHomeProtocol,
  readBotResponse,
  type BotRequestMethod,
} from "@t3tools/shared/custom/bot-home-protocol";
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
export function botHomeClient(connection: CustomServerConnection) {
  async function request<T>(
    path: string,
    method: BotRequestMethod,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetchCustomApi({
      connection,
      pathname: path,
      method,
      signal,
      includeJsonContentType: body !== undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return readBotResponse<T>(await response.json().catch(() => null), response.ok, (error) =>
      typeof error === "string" ? error : `HTTP ${response.status}`,
    );
  }
  const protocol = createBotHomeProtocol<HomeUpdate, ItemUpdate, string, { ok: true }>(request);
  const { list, runs, ...methods } = protocol;
  return {
    ...methods,
    list,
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
    uploadAvatar: async (id: string, body: BodyInit, mime: string) => {
      const response = await fetchCustomApi({
        connection,
        pathname: botAvatarPath(id),
        method: "POST",
        body,
        headers: { "Content-Type": mime },
      });
      return readBotResponse<{ bot: BotHomeSnapshot }>(
        await response.json(),
        response.ok,
        (error) => String(error ?? `HTTP ${response.status}`),
      ).bot;
    },
    avatarSource: async (id: string, revision: string) => {
      const { url, headers } = await prepareMobileCustomRequest(
        connection,
        botAvatarPath(id) + "?v=" + encodeURIComponent(revision),
      );
      return { uri: url, headers };
    },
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
