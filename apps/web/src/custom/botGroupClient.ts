import { requestBotGroupRuntime } from "@t3tools/shared/custom/group-rooms";
import type { EnvironmentId } from "@t3tools/contracts";
import type {
  BotHomeSnapshot,
  BotHomeSummary,
  BotItemStatus,
} from "@t3tools/shared/custom/orca-bot-types";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { consumeCustomEvents } from "./customEventsClient";
import { fetchWebCustomApi } from "./customHttpClient";

const PATH = "/api/custom/bots";

function groupBotPath(botId: string) {
  return `${PATH}/${encodeURIComponent(botId)}`;
}

async function readBotResponse<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export async function readGroupBot(
  environmentId: EnvironmentId,
  botId: string,
  signal: AbortSignal,
) {
  const { bot } = await readBotResponse<{ bot: BotHomeSnapshot }>(
    await fetchWebCustomApi(groupBotPath(botId), { environmentId, signal }),
  );
  return bot;
}

export async function updateGroupBotItem(input: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly itemId: string;
  readonly patch: {
    readonly status?: BotItemStatus;
    readonly assignee?: string;
    readonly comment?: { readonly text: string; readonly kind?: "comment" | "decision" };
  };
}) {
  const { bot } = await readBotResponse<{ bot: BotHomeSnapshot }>(
    await fetchWebCustomApi(
      `${groupBotPath(input.botId)}/items/${encodeURIComponent(input.itemId)}`,
      {
        environmentId: input.environmentId,
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input.patch),
      },
    ),
  );
  return bot;
}

const emptyCatalog: readonly BotHomeSummary[] = [];
const groupBotCatalog = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get): readonly BotHomeSummary[] => {
    if (environmentId === null) return emptyCatalog;
    const controller = new AbortController();
    let latestRequest: symbol | undefined;
    const refresh = () => {
      const request = Symbol();
      latestRequest = request;
      void fetchWebCustomApi(PATH, { environmentId, signal: controller.signal })
        .then(readBotResponse<{ bots: readonly BotHomeSummary[] }>)
        .then(({ bots }) => {
          if (!controller.signal.aborted && request === latestRequest) get.setSelf(bots);
        })
        .catch(() => undefined);
    };

    refresh();
    void consumeCustomEvents({
      environmentId,
      topic: "bots",
      signal: controller.signal,
      onReconnect: refresh,
      onMessage: refresh,
    }).catch(() => undefined);
    get.addFinalizer(() => controller.abort());
    return emptyCatalog;
  }).pipe(Atom.setIdleTTL(0)),
);

export function useGroupBotCatalog(environmentId: EnvironmentId | null) {
  return useAtomValue(groupBotCatalog(environmentId));
}

export async function groupRuntimeRequest(
  environmentId: EnvironmentId,
  roomId: string,
  action: string,
  body?: Readonly<Record<string, unknown>>,
  room?: () => Record<string, unknown>,
) {
  return requestBotGroupRuntime({
    action,
    body,
    room,
    send: (body) =>
      fetchWebCustomApi("/api/custom/group-rooms/" + encodeURIComponent(roomId) + "/" + action, {
        environmentId,
        method: body === undefined ? "GET" : "POST",
        ...(body === undefined
          ? {}
          : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      }),
  });
}
