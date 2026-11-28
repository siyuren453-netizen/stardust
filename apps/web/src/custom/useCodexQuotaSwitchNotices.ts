import type { OrchestrationV2Run, RunId, ServerProvider } from "@t3tools/contracts";

import { formatCodexQuotaSwitchNotice } from "./codexQuotaSwitchNotice";
import { useCodexSwitchText } from "./i18n/codexSwitchText";

export type CodexQuotaSwitchRun = Pick<
  OrchestrationV2Run,
  "id" | "providerInstanceId" | "providerFallbackOfRunId" | "codexQuotaPoolFromInstanceId"
>;

const NO_NOTICES: ReadonlyMap<RunId, string> = new Map();

export function useCodexQuotaSwitchNotices(
  runs: ReadonlyArray<CodexQuotaSwitchRun>,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyMap<RunId, string> {
  const t = useCodexSwitchText();
  if (providers.length === 0) return NO_NOTICES;
  const switched = runs.filter(
    (run) =>
      run.providerFallbackOfRunId !== undefined || run.codexQuotaPoolFromInstanceId !== undefined,
  );
  if (switched.length === 0) return NO_NOTICES;

  const providerById = new Map(providers.map((provider) => [provider.instanceId, provider]));
  const runById = new Map(runs.map((run) => [run.id, run]));
  const notices = new Map<RunId, string>();
  for (const run of switched) {
    const failedRun =
      run.providerFallbackOfRunId === undefined
        ? undefined
        : runById.get(run.providerFallbackOfRunId);
    const fromId = failedRun?.providerInstanceId ?? run.codexQuotaPoolFromInstanceId;
    if (fromId === undefined || fromId === run.providerInstanceId) continue;
    const from = providerById.get(fromId);
    const to = providerById.get(run.providerInstanceId);
    if (from?.driver !== "codex" || to?.driver !== "codex") continue;
    notices.set(
      run.id,
      formatCodexQuotaSwitchNotice(
        {
          from: from.displayName ?? from.instanceId,
          to: to.displayName ?? to.instanceId,
          quotaOrRateLimit: failedRun !== undefined,
        },
        t,
      ),
    );
  }
  return notices;
}
