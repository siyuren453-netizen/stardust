import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeftRightIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { useUiText } from "../i18n/useUiText";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  formatWaitElapsed,
  subscribeSharedPeerWaits,
  unwatchPeerWait,
  type ActivePeerWait,
} from "./peerDispatchClient";

const statusLabels = new Map<ActivePeerWait["status"], string>([
  ["dispatched", "Dispatched"],
  ["waiting", "Waiting"],
  ["waking", "Waking"],
]);

function ActiveWaitRow({
  wait,
  liveServerNowMs,
  environmentId,
  canUnwatch,
}: {
  readonly wait: ActivePeerWait;
  readonly liveServerNowMs: number;
  readonly environmentId: EnvironmentId;
  readonly canUnwatch: boolean;
}) {
  const text = useUiText();
  const navigate = useNavigate();
  const [cancelling, setCancelling] = useState(false);
  const sourceLabel = wait.sourceTitle.trim() || wait.sourceThreadId;
  const targetLabel = wait.targetTitle.trim() || wait.targetThreadId;
  const summary = wait.summary.trim();
  const statusKey = statusLabels.get(wait.status);
  const statusLabel = statusKey ? text(statusKey) : wait.status;
  const elapsedText = text("Waited {duration}", {
    duration: formatWaitElapsed(wait.createdAtMs, liveServerNowMs, text),
  });
  const hopBadgeVariant = wait.maxDepth > 0 && wait.depth >= wait.maxDepth ? "warning" : "info";

  const openThread = (rawThreadId: string) => {
    const trimmed = rawThreadId.trim();
    if (!trimmed) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId,
        threadId: ThreadId.make(trimmed),
      }),
    });
  };

  const handleUnwatch = async () => {
    if (cancelling) return;
    setCancelling(true);
    if (!(await unwatchPeerWait(wait.taskId, environmentId))) {
      setCancelling(false);
      toastManager.add({ type: "error", title: text("Could not cancel wait") });
    }
  };

  return (
    <li className="min-w-0 space-y-1.5 border-sidebar-border border-t pt-2">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 wrap-anywhere font-medium text-sidebar-foreground">
          <button
            type="button"
            data-wait-thread="source"
            aria-label={text("Open source thread {title}", { title: sourceLabel })}
            onClick={() => openThread(wait.sourceThreadId)}
            className="inline cursor-pointer text-left underline-offset-2 transition-colors hover:text-(--glimmer-accent) hover:underline focus-visible:rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {sourceLabel}
          </button>
          <span aria-hidden>{" → "}</span>
          <button
            type="button"
            data-wait-thread="target"
            aria-label={text("Open target thread {title}", { title: targetLabel })}
            onClick={() => openThread(wait.targetThreadId)}
            className="inline cursor-pointer text-left underline-offset-2 transition-colors hover:text-(--glimmer-accent) hover:underline focus-visible:rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {targetLabel}
          </button>
        </p>
        <Badge size="sm" variant={hopBadgeVariant}>
          <span className="font-mono tabular-nums">{`${wait.depth}/${wait.maxDepth}`}</span>
        </Badge>
      </div>
      {summary ? (
        <p className="line-clamp-2 wrap-anywhere text-2xs text-sidebar-muted-foreground">
          {summary}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-sidebar-muted-foreground">
        <span className="min-w-0 tabular-nums">
          <span
            className={wait.status === "waking" ? "font-medium text-info-foreground" : undefined}
          >
            {statusLabel}
          </span>
          {` · ${elapsedText}`}
        </span>
        {canUnwatch ? (
          <Button
            size="micro"
            variant="destructive-outline"
            disabled={cancelling}
            onClick={() => void handleUnwatch()}
          >
            <XIcon aria-hidden />
            <span>{cancelling ? text("Cancelling wait") : text("Cancel wait")}</span>
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ActiveWaitsForEnvironment({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const text = useUiText();
  const canUnwatch = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [state, setState] = useState<{
    readonly waits: readonly ActivePeerWait[];
    readonly serverNowMs: number;
    readonly receivedAtMs: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const waitCount = state?.waits.length ?? 0;
  const hasWaits = waitCount > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to authenticated peer-wait snapshots
  useEffect(
    () =>
      subscribeSharedPeerWaits(environmentId, ({ waits, serverNowMs }, receivedAtMs) => {
        setState({ waits, serverNowMs, receivedAtMs });
      }),
    [environmentId],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- advances elapsed wait durations only while visible
  useEffect(() => {
    if (!hasWaits) return;
    const tick = () => setNowMs(Date.now());
    const startTimer = () => window.setInterval(tick, 1_000);
    let timer = document.hidden ? undefined : startTimer();
    const syncVisibility = () => {
      window.clearInterval(timer);
      if (!document.hidden) {
        tick();
        timer = startTimer();
      }
    };
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [hasWaits]);

  if (!state?.waits.length) return null;

  const liveServerNowMs = state.serverNowMs + Math.max(0, nowMs - state.receivedAtMs);

  return (
    <section
      aria-label={text("Active waits")}
      className="space-y-2 rounded-lg border border-info/25 bg-sidebar-control-surface p-2.5 text-xs"
    >
      <h2 className="flex items-center gap-1.5 font-medium text-sidebar-foreground">
        <ArrowLeftRightIcon className="size-3.5 shrink-0 text-info-foreground" aria-hidden />
        {text("Active waits · {count}", { count: waitCount })}
      </h2>
      <ul className="max-h-52 space-y-2 overflow-y-auto">
        {state.waits.map((wait) => (
          <ActiveWaitRow
            key={wait.taskId}
            wait={wait}
            liveServerNowMs={liveServerNowMs}
            environmentId={environmentId}
            canUnwatch={canUnwatch}
          />
        ))}
      </ul>
    </section>
  );
}

export function ActiveWaitsBar() {
  const environmentId = usePrimaryEnvironmentId();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return environmentId && canRead ? (
    <ActiveWaitsForEnvironment key={environmentId} environmentId={environmentId} />
  ) : null;
}
