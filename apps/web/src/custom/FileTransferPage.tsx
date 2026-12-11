import { useNavigate, useLocation } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import { use, useState, useRef, useEffect } from "react";
import { KeepAliveHiddenContext } from "../components/chat/backgroundThread";
import { toastManager } from "../components/ui/toast";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  useMultiHostEnvironments,
  type MultiHostEnvironmentsResult,
} from "./multiHostEnvironments";
import { setWebFileTransferNotifier } from "./webFileTransferManager";
import { type ActiveTab } from "./fileTransferPagePresentation";
import { type TransferToast } from "./FileTransferRows";

import { useFileTransferHostData } from "./useFileTransferHostData";
import { useFileTransferHostActions } from "./useFileTransferHostActions";
import { FileTransferHostView } from "./FileTransferHostView";

export { restoreTextDraftAfterFailedSend } from "@t3tools/client-runtime/file-transfer/state";

const MAX_VISITED_TRANSFER_HOSTS = 2;

function updateVisitedTransferHosts(
  visitedHosts: readonly (EnvironmentId | null)[],
  registeredHosts: ReadonlySet<EnvironmentId | null>,
  activeHost: EnvironmentId | null,
): readonly (EnvironmentId | null)[] {
  const retained = visitedHosts.filter((id) => registeredHosts.has(id) && id !== activeHost);
  retained.push(activeHost);
  const next = retained.slice(-MAX_VISITED_TRANSFER_HOSTS);
  if (
    next.length === visitedHosts.length &&
    next.every((id, index) => id === visitedHosts[index])
  ) {
    return visitedHosts;
  }
  return next;
}

export function FileTransferPage() {
  const keepAliveHidden = use(KeepAliveHiddenContext);
  const { allTargets, primaryEnvironmentId, labelById } = useMultiHostEnvironments();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const effectiveEnvironmentId: EnvironmentId | null =
    selectedEnvironmentId &&
    allTargets.some((target) => target.environmentId === selectedEnvironmentId)
      ? selectedEnvironmentId
      : (primaryEnvironmentId ?? allTargets[0]?.environmentId ?? null);
  const [visitedHosts, setVisitedHosts] = useState<readonly (EnvironmentId | null)[]>(() => [
    effectiveEnvironmentId,
  ]);
  const registeredHosts = new Set<EnvironmentId | null>(
    allTargets.map((target) => target.environmentId),
  );
  registeredHosts.add(effectiveEnvironmentId);
  const registeredHostTokens: string[] = [];
  for (const target of allTargets) {
    registeredHostTokens.push(target.environmentId);
  }
  registeredHostTokens.push(effectiveEnvironmentId ?? "");
  const registeredHostsKey = registeredHostTokens.join("\0");
  const nextVisitedHosts = updateVisitedTransferHosts(
    visitedHosts,
    registeredHosts,
    effectiveEnvironmentId,
  );
  if (nextVisitedHosts !== visitedHosts) {
    setVisitedHosts(nextVisitedHosts);
  }
  const place = useLocation({
    select: (location): string | undefined =>
      typeof location.search.place === "string" ? location.search.place : undefined,
  });
  const navigate = useNavigate();
  const activeTab: ActiveTab = place ? "host-fs" : "dropbox";
  const setActiveTab = (tab: ActiveTab) =>
    void navigate({
      to: "/transfer",
      search: tab === "host-fs" ? { place: place ?? "computer" } : {},
    });

  const pendingNoticesRef = useRef(new Map<EnvironmentId | null, TransferToast[]>());
  const isCurrentHost = useStableCallback(
    (environmentId: EnvironmentId | null) => environmentId === effectiveEnvironmentId,
  );
  const notifyHost = useStableCallback(
    (environmentId: EnvironmentId | null, notice: TransferToast) => {
      if (isCurrentHost(environmentId)) {
        toastManager.add(notice);
      } else if (registeredHosts.has(environmentId)) {
        const pending = pendingNoticesRef.current.get(environmentId);
        if (pending) pending.push(notice);
        else pendingNoticesRef.current.set(environmentId, [notice]);
      }
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Routes background transfer notifications by their originating host.
  useEffect(() => {
    setWebFileTransferNotifier(({ environmentId, type, title }) => {
      notifyHost(environmentId ?? null, { type, title });
    });
    return () => setWebFileTransferNotifier(({ type, title }) => toastManager.add({ type, title }));
  }, [notifyHost]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Delivers a background notification when its originating host is shown.
  useEffect(() => {
    const registered = new Set(registeredHostsKey.split("\0"));
    for (const id of pendingNoticesRef.current.keys()) {
      if (!registered.has(id ?? "")) pendingNoticesRef.current.delete(id);
    }
    if (keepAliveHidden) return;
    const notices = pendingNoticesRef.current.get(effectiveEnvironmentId);
    if (notices) {
      pendingNoticesRef.current.delete(effectiveEnvironmentId);
      for (const notice of notices) toastManager.add(notice);
    }
  }, [effectiveEnvironmentId, keepAliveHidden, registeredHostsKey]);

  const renderedHosts = [...nextVisitedHosts].toSorted((left, right) =>
    (left ?? "").localeCompare(right ?? ""),
  );

  return renderedHosts.map((environmentId) => (
    <FileTransferHostPage
      key={environmentId ?? ""}
      effectiveEnvironmentId={environmentId}
      allTargets={allTargets}
      labelById={labelById}
      activeTab={activeTab}
      place={place}
      onSwitchTab={setActiveTab}
      onSelectHost={setSelectedEnvironmentId}
      inactiveHost={environmentId !== effectiveEnvironmentId}
      keepAliveHidden={keepAliveHidden || environmentId !== effectiveEnvironmentId}
      isCurrentHost={isCurrentHost}
      notifyHost={notifyHost}
    />
  ));
}

function FileTransferHostPage({
  effectiveEnvironmentId,
  allTargets,
  labelById,
  activeTab,
  place,
  onSwitchTab,
  onSelectHost,
  inactiveHost,
  keepAliveHidden,
  isCurrentHost,
  notifyHost,
}: Pick<MultiHostEnvironmentsResult, "allTargets" | "labelById"> & {
  readonly effectiveEnvironmentId: EnvironmentId | null;
  readonly activeTab: ActiveTab;
  readonly place: string | undefined;
  readonly onSwitchTab: (tab: ActiveTab) => void;
  readonly onSelectHost: (environmentId: EnvironmentId) => void;
  readonly inactiveHost: boolean;
  readonly keepAliveHidden: boolean;
  readonly isCurrentHost: (environmentId: EnvironmentId | null) => boolean;
  readonly notifyHost: (environmentId: EnvironmentId | null, notice: TransferToast) => void;
}) {
  const data = useFileTransferHostData({
    effectiveEnvironmentId,
    allTargets,
    labelById,
    activeTab,
    onSwitchTab,
    onSelectHost,
    inactiveHost,
    keepAliveHidden,
    isCurrentHost,
    notifyHost,
  });
  const actions = useFileTransferHostActions(data);
  const root = data.hostRoots.find((entry) => entry.id === place);
  const shortcutPath = root?.path;
  const { navigateHostDirectory } = data;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opens the selected file location when its host roots arrive.
  useEffect(() => {
    if (!keepAliveHidden && shortcutPath) navigateHostDirectory(shortcutPath);
  }, [shortcutPath, keepAliveHidden, navigateHostDirectory]);
  return <FileTransferHostView {...data} {...actions} />;
}
