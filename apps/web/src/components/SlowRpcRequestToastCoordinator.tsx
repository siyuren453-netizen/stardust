import { msg, T, Var } from "gt-react";

import {
  isMobileWakeupEnvironment,
  MOBILE_RESUME_TOAST_SUPPRESSION_MS,
  subscribeWebLifecycleWakeups,
} from "../connection/mobileWakeups";
import { m } from "../i18n/messages";
import { type SlowRpcAckRequest, subscribeSlowRpcAckRequests } from "../rpc/requestLatencyState";
import { toastManager } from "./ui/toast";

function describeSlowRequests(requests: ReadonlyArray<SlowRpcAckRequest>): string {
  const count = requests.length;
  const thresholdSeconds = Math.round(
    Math.min(...requests.map((request) => request.thresholdMs)) / 1000,
  );

  return m(
    msg(
      "{count, plural, one {{count} request} other {{count} requests}} waiting longer than {thresholdSeconds}s.",
      { count, thresholdSeconds },
    ),
  );
}

function SlowRequestDetails({ requests }: { requests: ReadonlyArray<SlowRpcAckRequest> }) {
  return (
    <ul className="space-y-2.5 text-xs text-muted-foreground">
      {requests.map((request) => (
        <li
          className="min-w-0 border-border/50 border-b pb-2 last:border-b-0 last:pb-0"
          key={request.requestId}
        >
          <div className="wrap-break-word font-medium text-foreground">{request.tag}</div>
          <div className="mt-0.5 text-3xs opacity-75">
            <T>
              Started <Var>{new Date(request.startedAt).toLocaleTimeString()}</Var>
            </T>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One warning toast that tracks the set of slow requests while any are outstanding. */
export function startSlowRpcRequestToasts(): () => void {
  const mobile = isMobileWakeupEnvironment();
  let toastId: ReturnType<typeof toastManager.add> | null = null;
  let latestRequests: ReadonlyArray<SlowRpcAckRequest> = [];
  let suppressUntilMs = 0;
  let releaseTimer: ReturnType<typeof setTimeout> | null = null;

  const clearReleaseTimer = () => {
    if (releaseTimer !== null) {
      clearTimeout(releaseTimer);
      releaseTimer = null;
    }
  };

  const syncToast = () => {
    if (latestRequests.length === 0) {
      clearReleaseTimer();
      if (toastId !== null) {
        toastManager.close(toastId);
        toastId = null;
      }
      return;
    }

    if (mobile && toastId === null) {
      // Overdue timers fire immediately when iOS unfreezes a background tab; wait for the
      // fast silent-socket reconnect window to settle dead-socket RPCs before warning.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        clearReleaseTimer();
        return;
      }
      const remainingMs = suppressUntilMs - Date.now();
      if (remainingMs > 0) {
        if (releaseTimer === null) {
          releaseTimer = setTimeout(() => {
            releaseTimer = null;
            syncToast();
          }, remainingMs);
        }
        return;
      }
    }

    const nextToast = {
      data: {
        expandableContent: <SlowRequestDetails requests={latestRequests} />,
        expandableDescriptionTrigger: true,
        expandableLabels: { collapse: m(msg("Hide requests")), expand: m(msg("Show requests")) },
      },
      description: describeSlowRequests(latestRequests),
      timeout: 0,
      title: m(msg("Some requests are slow")),
      type: "warning" as const,
    };

    if (toastId === null) {
      toastId = toastManager.add(nextToast);
    } else {
      toastManager.update(toastId, nextToast);
    }
  };

  const unsubscribeLifecycle = mobile
    ? subscribeWebLifecycleWakeups(
        () => {
          suppressUntilMs = Date.now() + MOBILE_RESUME_TOAST_SUPPRESSION_MS;
          clearReleaseTimer();
          syncToast();
        },
        { mobile: true },
      )
    : () => {};

  const unsubscribe = subscribeSlowRpcAckRequests((slowRequests) => {
    latestRequests = slowRequests;
    syncToast();
  });

  return () => {
    unsubscribe();
    unsubscribeLifecycle();
    clearReleaseTimer();
    if (toastId !== null) toastManager.close(toastId);
  };
}
