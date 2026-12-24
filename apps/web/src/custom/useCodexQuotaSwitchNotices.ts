import type { OrchestrationV2Run, RunId, ServerProvider } from "@t3tools/contracts";

import { formatCodexQuotaSwitchNotice } from "./codexQuotaSwitchNotice";
import { useCodexSwitchText } from "./i18n/codexSwitchText";
import { useLocale } from "gt-react";
import { useState } from "react";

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
  const locale = useLocale();
  const [cache, setCache] = useState<{ signature: string; value: ReadonlyMap<RunId, string> }>({
    signature: "",
    value: NO_NOTICES,
  });
  if (providers.length === 0) return NO_NOTICES;
  const switched = runs.filter(
    (run) =>
      run.providerFallbackOfRunId !== undefined || run.codexQuotaPoolFromInstanceId !== undefined,
  );
  if (switched.length === 0) return NO_NOTICES;

  const providerSignature = providers
    .map(
      (provider) =>
        `${provider.instanceId}\u0000${provider.driver}\u0000${provider.displayName ?? ""}`,
    )
    .join("\u0001");
  const runSignature = runs
    .map(
      (run) =>
        `${run.id}\u0000${run.providerInstanceId}\u0000${run.providerFallbackOfRunId ?? ""}\u0000${run.codexQuotaPoolFromInstanceId ?? ""}`,
    )
    .join("\u0001");
  const signature = `${locale}\u0002${providerSignature}\u0002${runSignature}`;
  if (cache.signature === signature) return cache.value;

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
  if (notices.size === 0) return NO_NOTICES;
  setCache({ signature, value: notices });
  return notices;
}
