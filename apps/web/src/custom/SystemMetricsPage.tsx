import type { EnvironmentId } from "@t3tools/contracts";
import { use, useEffect, useRef, useState } from "react";

import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { useStableCallback } from "../hooks/useStableCallback";
import { DirectionASystemMetricsView } from "./DirectionASystemMetricsView";
import { useMultiHostEnvironments } from "./multiHostEnvironments";
import {
  fetchSystemMetrics,
  subscribeSystemMetrics,
  type SystemMetricsPayload,
} from "./systemMetricsClient";

export function SystemMetricsPage() {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const { allTargets, primaryEnvironmentId } = useMultiHostEnvironments();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const effectiveEnvironmentId: EnvironmentId | null =
    selectedEnvironmentId &&
    allTargets.some((target) => target.environmentId === selectedEnvironmentId)
      ? selectedEnvironmentId
      : (primaryEnvironmentId ?? allTargets[0]?.environmentId ?? null);

  const [payload, setPayload] = useState<SystemMetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const manualAbortRef = useRef<AbortController | null>(null);

  const handleSelectHost = (nextId: EnvironmentId) => {
    if (nextId === effectiveEnvironmentId) return;
    manualAbortRef.current?.abort();
    setSelectedEnvironmentId(nextId);
    setPayload(null);
    setErrorMessage(null);
    setLoading(true);
  };

  const handleManualRefresh = useStableCallback(async () => {
    manualAbortRef.current?.abort();
    const controller = new AbortController();
    manualAbortRef.current = controller;
    setRefreshing(true);

    const result = await fetchSystemMetrics({
      environmentId: effectiveEnvironmentId,
      forceRefresh: true,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;

    if (result.ok) {
      setPayload(result.data);
      setErrorMessage(null);
      setLoading(false);
    } else if (!result.aborted) {
      setErrorMessage(result.error);
      setLoading(false);
    }
    if (manualAbortRef.current === controller) {
      setRefreshing(false);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to authenticated on-demand SSE metrics stream when active and tears down immediately when paused, keep-alive hidden, or unmounted so the server stops sampling.
  useEffect(() => {
    if (paused || keepAliveHidden) {
      manualAbortRef.current?.abort();
      return;
    }

    const unsubscribe = subscribeSystemMetrics({
      environmentId: effectiveEnvironmentId,
      onSnapshot: (next) => {
        setPayload(next);
        setErrorMessage(null);
        setLoading(false);
      },
      onStateChange: () => {},
      onError: (message) => {
        setErrorMessage(message);
        setLoading(false);
      },
    });

    return () => {
      unsubscribe();
    };
  }, [paused, keepAliveHidden, effectiveEnvironmentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Aborts any pending manual refresh request when leaving the page.
  useEffect(() => {
    return () => {
      manualAbortRef.current?.abort();
    };
  }, []);

  return (
    <DirectionASystemMetricsView
      payload={payload}
      loading={loading}
      refreshing={refreshing}
      paused={paused}
      errorMessage={errorMessage}
      allTargets={allTargets}
      effectiveEnvironmentId={effectiveEnvironmentId}
      onSelectHost={handleSelectHost}
      onTogglePause={() => setPaused((current) => !current)}
      onRefresh={() => void handleManualRefresh()}
    />
  );
}
