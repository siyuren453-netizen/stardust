import { useAtomValue } from "@effect/atom-react";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import { Link, useParams } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShell } from "~/state/entities";
import { environmentPresentations } from "~/state/presentation";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { resolveThreadRouteRef } from "~/threadRoutes";
import {
  codexQuotaPool,
  createQuotaTopbarSelector,
  DEFAULT_QUOTA_PREFERENCES,
  isCodexPoolMemberAccount,
  mergeCodexQuotaPins,
  migrateQuotaPreferences,
  QUOTA_PREFERENCES_KEY,
  QuotaPreferencesSchema,
  resolveQuotaVisualTone,
  selectQuotaTopbarPrimaryAccount,
} from "../usage/quotaTopbarModel";

export function ShellQuotaCapsule() {
  const gt = useGT();
  const [selector] = useState(() => createQuotaTopbarSelector());
  const { accounts, presentations } = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
    selector,
  );
  const [stored] = useLocalStorage(
    QUOTA_PREFERENCES_KEY,
    DEFAULT_QUOTA_PREFERENCES,
    QuotaPreferencesSchema,
  );
  const threadRef = resolveThreadRouteRef(useParams({ strict: false }));
  const thread = useQuietThreadShell(threadRef);
  const instanceId = thread ? resolveThreadProviderStack(thread).at(-1) : undefined;
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const pool = codexQuotaPool(
    presentations,
    threadRef?.environmentId ?? primaryEnvironmentId,
    instanceId,
    now,
  );
  const preferences = migrateQuotaPreferences(stored, accounts);
  const selected = selectQuotaTopbarPrimaryAccount({
    accounts: pool
      ? [pool.account, ...accounts.filter((a) => !isCodexPoolMemberAccount(a, pool))]
      : accounts,
    preferences: pool ? mergeCodexQuotaPins(preferences, accounts, pool) : preferences,
    current:
      threadRef && instanceId ? { environmentId: threadRef.environmentId, instanceId } : null,
    now,
  });
  if (!selected || selected.remaining === null) return null;

  const tone = resolveQuotaVisualTone({
    remaining: selected.remaining,
    state: selected.state,
    blocked: Boolean(selected.blocked),
    hasError: selected.account.failed,
  });
  const label = `${gt("Quota")} · ${selected.account.title} · ${selected.remaining}%`;
  return (
    <Link
      to="/usage"
      draggable={false}
      aria-label={label}
      data-shell-quota={tone}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border px-2 text-xs font-medium tabular-nums text-foreground hover:bg-muted"
    >
      <span aria-hidden="true" className="size-1.5 rounded-full" />
      {selected.remaining}%
    </Link>
  );
}
