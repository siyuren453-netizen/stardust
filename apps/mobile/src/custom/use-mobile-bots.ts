import * as Option from "effect/Option";
import { useMemo, useSyncExternalStore } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import { usePreparedConnection } from "../state/session";
import { botHomeClient, type BotHomeClient } from "./botHomeClient";
import { resolveCustomServerConnectionFromPrepared } from "./customHttp";

const EMPTY_BOTS: readonly BotHomeSummary[] = [];

export function useMobileBotClient(environmentId: EnvironmentId | null) {
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  return useMemo(() => {
    const connection = resolveCustomServerConnectionFromPrepared(prepared);
    return connection ? botHomeClient(connection) : null;
  }, [prepared]);
}

function createBotDirectory(botApi: BotHomeClient | null) {
  let bots = EMPTY_BOTS;
  return {
    getSnapshot: () => bots,
    subscribe: (notify: () => void) =>
      botApi?.watch((received) => {
        bots = received;
        notify();
      }) ?? (() => {}),
  };
}

const subscribeInactive = () => () => {};

export function useMobileBotDirectory(botApi: BotHomeClient | null, active: boolean) {
  const directory = useMemo(() => createBotDirectory(botApi), [botApi]);
  return useSyncExternalStore(
    active ? directory.subscribe : subscribeInactive,
    directory.getSnapshot,
  );
}
