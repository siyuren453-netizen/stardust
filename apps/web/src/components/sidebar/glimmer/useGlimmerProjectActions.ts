import {
  parseScopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
  scopedProjectKey,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { safeErrorLogAttributes } from "@t3tools/client-runtime/errors";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuItem,
  type EnvironmentId,
  type ScopedThreadRef,
  type SidebarProjectGroupingMode,
  type ThreadId,
} from "@t3tools/contracts";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { useRouter } from "@tanstack/react-router";
import { msg } from "gt-react";
import React, { useInsertionEffect, useRef, useState } from "react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useProjectPin } from "~/hooks/useProjectGroupUpdate";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { useUiText } from "~/i18n/useUiText";
import { platformProfile } from "~/lib/PlatformProfile";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { splitWorkbenchText } from "../../../custom/i18n/splitWorkbenchText";
import {
  PRIMARY_PANE_ID,
  getSplitWorkbenchSnapshot,
  isSplitWorkbenchChromeVisible,
  openTabInPane,
  openThreadFromSidebar,
  splitPane,
} from "../../../custom/splitWorkbench";
import { useNewThreadHandler } from "../../../hooks/useHandleNewThread";
import { useThreadActions } from "../../../hooks/useThreadActions";
import { releaseProjectDraftUploads } from "../../../lib/composerDraftUploads";
import { useOpenPrLink } from "../../../lib/openPullRequestLink";
import { isMacPlatform } from "../../../lib/utils";
import { readLocalApi } from "../../../localApi";
import {
  derivePhysicalProjectKey,
  deriveProjectGroupingOverrideKey,
  selectProjectGroupingSettings,
} from "../../../logicalProject";
import {
  defaultProjectMember,
  projectMemberMenu,
  readDefaultMember,
  rememberDefaultMember,
} from "../../../projectMemberSelection";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useSidebarPendingFileDropStore } from "../../../sidebarPendingFileDropStore";
import {
  getPinnedProjects,
  isProjectFirst,
  projectPinKey,
  togglePinnedProjectKey,
} from "../../../sidebarProjectFirst";
import {
  buildSidebarProjectSnapshots,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
} from "../../../sidebarProjectGrouping";
import { useThreadPlacementStore } from "../../../sidebarThreadPlacement";
import {
  readProjects,
  readThreadShell,
  useProjects,
  waitForProjectRemoval,
} from "../../../state/entities";
import { readUnloadedThreadCount } from "../../../state/olderSettledShelf";
import { projectEnvironment } from "../../../state/projects";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { isCategoryProjectKey, openThreadCategoryPicker } from "../../../threadCategories";
import { buildThreadRouteParams } from "../../../threadRoutes";
import {
  getThreadKeysToDeselectAfterDelete,
  useThreadSelectionStore,
} from "../../../threadSelectionStore";
import type { SidebarThreadSummary } from "../../../types";
import { canShareWithGuestAtom } from "../../chat/guestShareAvailability";
import { openGuestShareDialog } from "../../chat/guestShareDialogState";
import {
  archiveSelectedThreadEntries,
  buildMultiSelectThreadContextMenuItems,
  deleteSelectedThreadEntries,
  isSidebarNestedLinkClick,
  isTrailingDoubleClick,
} from "../../LegacySidebar.logic";
import { useSidebar } from "../../ui/sidebar";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { isProjectSticky } from "../stickyProjects.logic";
import { useStickyProjectsStore } from "../stickyProjectsStore";
import { useThreadMove } from "../ThreadMoveProvider";
import { checkTaskPermission, formatProjectMemberActionLabel } from "./sidebarHelpers";

export function useGlimmerProjectActions(input: {
  readonly project: SidebarProjectSnapshot | null;
  readonly sidebarThreads: readonly SidebarThreadSummary[];
  readonly projectThreads: readonly SidebarThreadSummary[];
  readonly handleNewThread: ReturnType<typeof useNewThreadHandler>;
  readonly archiveThread: ReturnType<typeof useThreadActions>["archiveThread"];
  readonly deleteThread: ReturnType<typeof useThreadActions>["deleteThread"];
  readonly markThreadUnread: ReturnType<typeof useThreadActions>["markThreadUnread"];
  readonly suppressProjectClickForContextMenuRef: React.RefObject<boolean>;
}) {
  const {
    project,
    sidebarThreads,
    projectThreads,
    handleNewThread,
    archiveThread,
    deleteThread,
    markThreadUnread,
    suppressProjectClickForContextMenuRef,
  } = input;
  const uiText = useUiText();
  const appSettingsConfirmThreadDelete = useClientSettings<boolean>(
    (settings) => settings.confirmThreadDelete,
  );
  const appSettingsConfirmThreadArchive = useClientSettings<boolean>(
    (settings) => settings.confirmThreadArchive,
  );
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const updateSettings = updateClientSettings;
  const router = useRouter();
  const queuePendingFileDrop = useSidebarPendingFileDropStore((s) => s.queuePendingFileDrop);
  const clearPendingFileDrop = useSidebarPendingFileDropStore((s) => s.clearPendingFileDrop);
  const { isMobile, setOpenMobile } = useSidebar();
  const toggleThreadSelection = useThreadSelectionStore((state) => state.toggleThread);
  const rangeSelectTo = useThreadSelectionStore((state) => state.rangeSelectTo);
  const clearSelection = useThreadSelectionStore((state) => state.clearSelection);
  const removeFromSelection = useThreadSelectionStore((state) => state.removeFromSelection);
  const setSelectionAnchor = useThreadSelectionStore((state) => state.setAnchor);
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{
    threadId: ThreadId;
  }>({
    onCopy: (ctx) => {
      toastManager.add({
        type: "success",
        title: uiText("Thread ID copied"),
        description: ctx.threadId,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to copy thread ID"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    },
  });
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{
    path: string;
  }>({
    onCopy: (ctx) => {
      toastManager.add({
        type: "success",
        title: uiText("Path copied"),
        description: ctx.path,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to copy path"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    },
  });
  const openPrLink = useOpenPrLink();
  const { pinThread, confirmAndUnpinThread, unsnoozeThread, settleThread, unsettleThread } =
    useThreadActions();
  const allProjects = useProjects();
  const threadMove = useThreadMove();

  const sidebarThreadByKey = new Map(
    sidebarThreads.map(
      (thread) =>
        [scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), thread] as const,
    ),
  );
  // Keep a ref so callbacks can read the latest map without appearing in
  // dependency arrays (avoids invalidating every thread-row memo on each
  // thread-list change).
  const sidebarThreadByKeyRef = useRef(sidebarThreadByKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep registered callbacks reading the committed thread map without resubscribing every row.
  useInsertionEffect(() => {
    sidebarThreadByKeyRef.current = sidebarThreadByKey;
  });

  const [renamingThreadKey, setRenamingThreadKey] = useState<string | null>(null);
  const [renamingTitle, setRenamingTitle] = useState("");
  const [confirmingArchiveThreadKey, setConfirmingArchiveThreadKey] = useState<string | null>(null);
  const [projectRenameTarget, setProjectRenameTarget] = useState<SidebarProjectGroupMember | null>(
    null,
  );
  const [projectRenameTitle, setProjectRenameTitle] = useState("");
  const canRenameProject = useEnvironmentScope(
    projectRenameTarget?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const [projectGroupingTarget, setProjectGroupingTarget] =
    useState<SidebarProjectGroupMember | null>(null);
  const [projectGroupingSelection, setProjectGroupingSelection] = useState<
    SidebarProjectGroupingMode | "inherit"
  >("inherit");
  const renamingCommittedRef = useRef(false);
  const renamingInputRef = useRef<HTMLInputElement | null>(null);
  const confirmArchiveButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  const memberProjectByScopedKey = new Map(
    (project?.memberProjects ?? []).map((member) => [
      scopedProjectKey(scopeProjectRef(member.environmentId, member.id)),
      member,
    ]),
  );
  const memberThreadCountByPhysicalKey = (() => {
    const counts = new Map<string, number>(
      (project?.memberProjects ?? []).map((member) => [member.physicalProjectKey, 0] as const),
    );
    for (const thread of projectThreads) {
      const member = memberProjectByScopedKey.get(
        scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
      );
      if (!member) {
        continue;
      }
      counts.set(member.physicalProjectKey, (counts.get(member.physicalProjectKey) ?? 0) + 1);
    }
    return counts;
  })();

  const openProjectRenameDialog = (member: SidebarProjectGroupMember) => {
    if (!checkTaskPermission(member.environmentId)) return;
    setProjectRenameTarget(member);
    setProjectRenameTitle(stardustDisplayText(member.title));
  };

  const openProjectGroupingDialog = (member: SidebarProjectGroupMember) => {
    const overrideKey = deriveProjectGroupingOverrideKey(member);
    setProjectGroupingTarget(member);
    setProjectGroupingSelection(
      projectGroupingSettings.sidebarProjectGroupingOverrides?.[overrideKey] ?? "inherit",
    );
  };

  const removeProject = async (member: SidebarProjectGroupMember) => {
    const memberProjectRef = scopeProjectRef(member.environmentId, member.id);
    const result = await deleteProject({
      environmentId: member.environmentId,
      input: {
        projectId: member.id,
        force: true,
      },
    });
    if (result._tag === "Failure") {
      return result;
    }
    await waitForProjectRemoval(memberProjectRef);
    const draftStore = useComposerDraftStore.getState();
    releaseProjectDraftUploads(
      memberProjectRef,
      sidebarThreads
        .filter(
          (thread) =>
            thread.environmentId === member.environmentId && thread.projectId === member.id,
        )
        .map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
    );
    const projectDraftThread = draftStore.getDraftThreadByProjectRef(memberProjectRef);
    if (projectDraftThread) {
      draftStore.clearDraftThread(projectDraftThread.draftId);
    }
    draftStore.clearProjectDraftThreadId(memberProjectRef);
    return result;
  };

  const handleRemoveProject = async (member: SidebarProjectGroupMember) => {
    if (!checkTaskPermission(member.environmentId)) return;
    const api = readLocalApi();
    if (!api) {
      return;
    }
    const memberProjectRef = scopeProjectRef(member.environmentId, member.id);
    const memberThreadCount =
      (memberThreadCountByPhysicalKey.get(member.physicalProjectKey) ?? 0) +
      readUnloadedThreadCount(
        [{ environmentId: member.environmentId, id: member.id }],
        sidebarThreads,
      );
    if (memberThreadCount > 0) {
      const warningToastId = toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: uiText("Project is not empty"),
          description: uiText("Delete all threads in this project before removing it."),
          actionVariant: "destructive",
          actionProps: {
            children: uiText("Delete anyway"),
            onClick: () => {
              void (async () => {
                toastManager.close(warningToastId);
                await new Promise<void>((resolve) => {
                  window.setTimeout(resolve, 180);
                });
                if (!checkTaskPermission(member.environmentId)) return;
                const latestProjectThreads = Array.from(
                  sidebarThreadByKeyRef.current.values(),
                ).filter(
                  (thread) =>
                    thread.environmentId === memberProjectRef.environmentId &&
                    thread.projectId === memberProjectRef.projectId,
                );
                const threadCount =
                  latestProjectThreads.length +
                  readUnloadedThreadCount(
                    [{ environmentId: member.environmentId, id: member.id }],
                    latestProjectThreads,
                  );
                const confirmed = await api.dialogs.confirm(
                  threadCount > 0
                    ? [
                        `Remove project "${stardustDisplayText(member.title)}" and delete its ${threadCount} thread${threadCount === 1 ? "" : "s"}?`,
                        `Path: ${member.workspaceRoot}`,
                        ...(member.environmentLabel
                          ? [`Environment: ${member.environmentLabel}`]
                          : []),
                        "This permanently clears conversation history for those threads and any archived threads.",
                        "This removes only this project entry.",
                        "This action cannot be undone.",
                      ].join("\n")
                    : [
                        `Remove project "${stardustDisplayText(member.title)}"?`,
                        `Path: ${member.workspaceRoot}`,
                        ...(member.environmentLabel
                          ? [`Environment: ${member.environmentLabel}`]
                          : []),
                        "This permanently clears any archived conversation history.",
                        "This removes only this project entry.",
                      ].join("\n"),
                  { variant: "destructive" },
                );
                if (!confirmed) {
                  return;
                }
                const result = await removeProject(member);
                if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                  const error = squashAtomCommandFailure(result);
                  toastManager.add(
                    stackedThreadToast({
                      type: "error",
                      title: uiText('Failed to remove "{0}"', {
                        "0": stardustDisplayText(member.title),
                      }),
                      description:
                        error instanceof Error
                          ? error.message
                          : m(msg("Unknown error removing project.")),
                    }),
                  );
                }
              })().catch((error) => {
                const message =
                  error instanceof Error
                    ? error.message
                    : m(msg("Unknown error removing project."));
                console.error("Failed to remove project", {
                  projectId: member.id,
                  environmentId: member.environmentId,
                  ...safeErrorLogAttributes(error),
                });
                toastManager.add(
                  stackedThreadToast({
                    type: "error",
                    title: uiText('Failed to remove "{0}"', {
                      "0": stardustDisplayText(member.title),
                    }),
                    description: message,
                  }),
                );
              });
            },
          },
        }),
      );
      return;
    }
    const message = [
      `Remove project "${stardustDisplayText(member.title)}"?`,
      `Path: ${member.workspaceRoot}`,
      ...(member.environmentLabel ? [`Environment: ${member.environmentLabel}`] : []),
      "This permanently clears any archived conversation history.",
      "This removes only this project entry.",
    ].join("\n");
    const confirmed = await api.dialogs.confirm(message, { variant: "destructive" });
    if (!confirmed) {
      return;
    }
    const result = await removeProject(member);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const errorMessage =
        error instanceof Error ? error.message : m(msg("Unknown error removing project."));
      console.error("Failed to remove project", {
        projectId: member.id,
        environmentId: member.environmentId,
        ...safeErrorLogAttributes(error),
      });
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText('Failed to remove "{0}"', { "0": stardustDisplayText(member.title) }),
          description: errorMessage,
        }),
      );
    }
  };

  const openMemberSettings = (member: SidebarProjectGroupMember) => {
    const groups = buildSidebarProjectSnapshots({
      projects: readProjects(),
      workspaceCollections: false,
      settings: projectGroupingSettings,
      primaryEnvironmentId: member.environmentId,
      resolveEnvironmentLabel: () => null,
    });
    const group = groups.find((entry) =>
      entry.memberProjects.some(
        (item) => item.id === member.id && item.environmentId === member.environmentId,
      ),
    );
    if (!group) return;
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/settings/projects",
      search: {
        project: group.projectKey,
        machine: member.environmentId,
        checkout: member.physicalProjectKey,
      },
    });
  };

  const handleProjectButtonContextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    // A category row stands for several real projects; project actions (rename, delete,
    // settings) must never reach whichever project happens to back the row.
    if (!project || isCategoryProjectKey(project.projectKey)) return;
    suppressProjectClickForContextMenuRef.current = true;
    void (async () => {
      const api = readLocalApi();
      if (!api) return;
      const actionHandlers = new Map<string, () => Promise<void> | void>();
      const makeLeaf = (
        action: "rename" | "grouping" | "copy-path" | "delete" | "settings",
        member: SidebarProjectGroupMember,
        options?: {
          destructive?: boolean;
          disabled?: boolean;
        },
      ): ContextMenuItem<string> => {
        const id = `${action}:${member.physicalProjectKey}`;
        actionHandlers.set(id, () => {
          switch (action) {
            case "settings":
              openMemberSettings(member);
              return;
            case "rename":
              openProjectRenameDialog(member);
              return;
            case "grouping":
              openProjectGroupingDialog(member);
              return;
            case "copy-path":
              copyPathToClipboard(member.workspaceRoot, { path: member.workspaceRoot });
              return;
            case "delete":
              return handleRemoveProject(member);
          }
        });
        return {
          id,
          label: formatProjectMemberActionLabel(member, project.groupedProjectCount),
          ...(options?.destructive ? { destructive: true } : {}),
          ...(options?.disabled ? { disabled: true } : {}),
        };
      };
      const buildTargetedItem = (
        action: "rename" | "grouping" | "copy-path" | "delete" | "settings",
        label: string,
        options?: {
          destructive?: boolean;
          isDisabled?: (member: SidebarProjectGroupMember) => boolean;
        },
      ): ContextMenuItem<string> => {
        if (project.memberProjects.length === 1) {
          const singleMember = project.memberProjects[0]!;
          return {
            ...makeLeaf(action, singleMember, {
              ...(options?.destructive ? { destructive: true } : {}),
              ...(options?.isDisabled?.(singleMember) ? { disabled: true } : {}),
            }),
            label,
            ...(action === "delete" ? { icon: "trash" } : {}),
          };
        }
        return {
          id: `${action}:submenu`,
          label,
          ...(action === "delete" ? { icon: "trash" } : {}),
          children: project.memberProjects.map((member) =>
            makeLeaf(action, member, {
              ...(options?.destructive ? { destructive: true } : {}),
              ...(options?.isDisabled?.(member) ? { disabled: true } : {}),
            }),
          ),
        };
      };
      const pinKey = projectPinKey(project);
      const isLocallyPinned = getPinnedProjects().some((entry) => entry.key === pinKey);
      const isPinned = isLocallyPinned || project.pinned;
      const canPinOnServer = canPinProjectGroup(project);
      actionHandlers.set("toggle-pinned", () => {
        if (isPinned) {
          if (isLocallyPinned) togglePinnedProjectKey(pinKey);
          if (project.pinned && canPinOnServer) setProjectGroupPinned(project, false);
        } else if (canPinOnServer) setProjectGroupPinned(project, true);
        else togglePinnedProjectKey(pinKey);
      });
      const stickyIdentities = useStickyProjectsStore.getState().identities;
      const isSticky = isProjectSticky(stickyIdentities, project);
      actionHandlers.set("toggle-sticky", () => {
        const store = useStickyProjectsStore.getState();
        if (isSticky) {
          for (const identity of store.identities) {
            if (isProjectSticky([identity], project)) store.removeStickyProject(identity);
          }
        } else {
          store.addStickyProject({ environmentId: project.environmentId, projectId: project.id });
        }
      });
      const clicked = await api.contextMenu.show(
        [
          ...(isProjectFirst(project)
            ? [
                {
                  id: "toggle-pinned",
                  label: isPinned ? uiText("Unpin") : uiText("Pin"),
                },
              ]
            : []),
          {
            id: "toggle-sticky",
            label: isSticky
              ? uiText("Remove from persistent projects")
              : uiText("Keep project visible"),
          },
          buildTargetedItem("rename", "Rename", {
            isDisabled: (member) =>
              !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
          }),
          buildTargetedItem("grouping", "Group into..."),
          buildTargetedItem("copy-path", "Copy Path"),
          buildTargetedItem("settings", "Project settings"),
          buildTargetedItem("delete", "Remove", {
            destructive: true,
            isDisabled: (member) =>
              !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
          }),
        ],
        {
          x: event.clientX,
          y: event.clientY,
        },
      );
      if (!clicked) {
        return;
      }
      await actionHandlers.get(clicked)?.();
    })();
  };

  const navigateToThread = (
    threadRef: ScopedThreadRef,
    options?: { readonly forcePrimary?: boolean },
  ) => {
    if (useThreadSelectionStore.getState().selectedThreadKeys.size > 0) {
      clearSelection();
    }
    setSelectionAnchor(scopedThreadKey(threadRef));
    if (isMobile) {
      setOpenMobile(false);
    }
    if (
      !isMobile &&
      !options?.forcePrimary &&
      isSplitWorkbenchChromeVisible(getSplitWorkbenchSnapshot())
    ) {
      const shell = readThreadShell(threadRef);
      const outcome = openThreadFromSidebar({
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        ...(shell?.title ? { title: shell.title } : {}),
      });
      if (outcome.handledInPane) {
        return Promise.resolve();
      }
      return router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(
            outcome.navigateTo.environmentId as EnvironmentId,
            outcome.navigateTo.threadId as ThreadId,
          ),
        ),
      });
    }
    return router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  const handleThreadFileDrop = async (threadRef: ScopedThreadRef, files: File[]) => {
    const dropId = queuePendingFileDrop({ threadRef, files });
    const targetPathname = router.buildLocation({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    }).pathname;
    if (targetPathname === router.state.location.pathname) return;
    const navResult = await settlePromise(() =>
      navigateToThread(threadRef, { forcePrimary: true }),
    );
    if (navResult._tag === "Failure" || targetPathname !== router.state.location.pathname) {
      clearPendingFileDrop(dropId);
    }
  };

  const handleThreadClick = (
    event: React.MouseEvent,
    threadRef: ScopedThreadRef,
    orderedProjectThreadKeys: readonly string[],
  ) => {
    if (isSidebarNestedLinkClick(event.target)) return;
    const isMac = isMacPlatform(platformProfile.platform);
    const isModClick = isMac ? event.metaKey : event.ctrlKey;
    const isShiftClick = event.shiftKey;
    const threadKey = scopedThreadKey(threadRef);
    if (isModClick) {
      event.preventDefault();
      toggleThreadSelection(threadKey);
      return;
    }
    if (isShiftClick) {
      event.preventDefault();
      rangeSelectTo(threadKey, orderedProjectThreadKeys);
      return;
    }
    // Ignore trailing double-clicks after modifier handling so rename does not navigate or break selection.
    if (isTrailingDoubleClick(event.detail)) {
      return;
    }
    void navigateToThread(threadRef);
  };

  const handleMultiSelectContextMenu = async (position: { x: number; y: number }) => {
    const api = readLocalApi();
    if (!api) return;
    const threadKeys = [...useThreadSelectionStore.getState().selectedThreadKeys];
    if (threadKeys.length === 0) return;
    const count = threadKeys.length;
    const selectedThreadEntries = threadKeys.flatMap((threadKey) => {
      const threadRef = parseScopedThreadKey(threadKey);
      const thread = threadRef ? readThreadShell(threadRef) : null;
      return threadRef && thread ? [{ threadKey, threadRef, thread }] : [];
    });
    const hasRunningThread = selectedThreadEntries.some(
      ({ thread }) => !threadRuntimeCanArchive(thread.runtime),
    );
    const canOperateSelection = selectedThreadEntries.every(({ threadRef }) =>
      readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope),
    );
    const clicked = await api.contextMenu.show(
      buildMultiSelectThreadContextMenuItems({ count, hasRunningThread }).map((item) =>
        item.id === "archive" || item.id === "delete"
          ? { ...item, disabled: item.disabled || !canOperateSelection }
          : item,
      ),
      position,
    );
    if (clicked === "mark-unread") {
      for (const { threadRef } of selectedThreadEntries) {
        markThreadUnread(threadRef);
      }
      clearSelection();
      return;
    }
    if (
      (clicked === "archive" || clicked === "delete") &&
      !selectedThreadEntries.every(({ threadRef }) => checkTaskPermission(threadRef.environmentId))
    ) {
      return;
    }
    if (clicked === "archive") {
      if (appSettingsConfirmThreadArchive) {
        const confirmed = await api.dialogs.confirm(
          m(
            msg("Archive {count, plural, one {{count} thread} other {{count} threads}}?", {
              count,
            }),
          ),
        );
        if (!confirmed) return;
      }
      if (
        !selectedThreadEntries.every(({ threadRef }) =>
          checkTaskPermission(threadRef.environmentId),
        )
      ) {
        return;
      }
      const archiveOutcome = await archiveSelectedThreadEntries({
        entries: selectedThreadEntries,
        archive: ({ threadRef }, onArchived) => archiveThread(threadRef, { onArchived }),
      });
      for (const failure of archiveOutcome.followupFailures) {
        if (isAtomCommandInterrupted(failure)) continue;
        const error = squashAtomCommandFailure(failure);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Thread archived, but navigation failed"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
      if (archiveOutcome.mutationFailure) {
        removeFromSelection(archiveOutcome.archivedThreadKeys);
        if (!isAtomCommandInterrupted(archiveOutcome.mutationFailure)) {
          const error = squashAtomCommandFailure(archiveOutcome.mutationFailure);
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: uiText("Failed to archive threads"),
              description: error instanceof Error ? error.message : uiText("An error occurred."),
            }),
          );
        }
        return;
      }
      removeFromSelection(threadKeys);
      return;
    }
    if (clicked !== "delete") return;
    if (appSettingsConfirmThreadDelete) {
      const confirmed = await api.dialogs.confirm(
        [
          `Delete ${count} thread${count === 1 ? "" : "s"}?`,
          "This permanently clears conversation history for these threads.",
        ].join("\n"),
        { variant: "destructive" },
      );
      if (!confirmed) return;
    }
    if (
      !selectedThreadEntries.every(({ threadRef }) => checkTaskPermission(threadRef.environmentId))
    ) {
      return;
    }
    const { deletedThreadKeys, firstFailure } = await deleteSelectedThreadEntries({
      entries: selectedThreadEntries,
      delete: ({ threadRef }, deletedThreadKeys) => deleteThread(threadRef, { deletedThreadKeys }),
    });
    if (firstFailure !== null) {
      const firstError = squashAtomCommandFailure(firstFailure);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to delete threads"),
          description:
            firstError instanceof Error ? firstError.message : uiText("An error occurred."),
        }),
      );
    }
    removeFromSelection(
      getThreadKeysToDeselectAfterDelete(threadKeys, deletedThreadKeys, (threadKey) => {
        const threadRef = parseScopedThreadKey(threadKey);
        return threadRef !== null && readThreadShell(threadRef) !== null;
      }),
    );
  };

  const createThreadForProjectMember = (member: SidebarProjectGroupMember) => {
    if (!project) return;
    if (isMobile) {
      setOpenMobile(false);
    }
    void (async () => {
      // No options: branch, worktree, and env mode come from the user's
      // configured defaults, never from the currently viewed thread.
      const result = await settlePromise(() =>
        handleNewThread(scopeProjectRef(member.environmentId, member.id)),
      );
      if (
        result._tag === "Success" &&
        result.value &&
        !rememberDefaultMember(project.sourceProjectKey ?? project.projectKey, member)
      ) {
        toastManager.add({
          type: "warning",
          title: uiText("Folder selected. Couldn’t save the device default."),
        });
      }
      if (result._tag === "Success" && result.value && project.providerModelSelection) {
        useComposerDraftStore
          .getState()
          .setModelSelection(result.value.draftId, project.providerModelSelection, {
            replaceOptions: true,
          });
      }
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Could not create thread"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
    })();
  };

  const handleCreateThreadClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!project) return;
    if (!event.altKey || project.memberProjects.length === 1) {
      const member = defaultProjectMember(
        project.memberProjects,
        sidebarThreads,
        readDefaultMember(project.sourceProjectKey ?? project.projectKey),
      );
      if (member) createThreadForProjectMember(member);
      return;
    }
    void (async () => {
      const api = readLocalApi();
      if (!api) {
        return;
      }
      const clickedResult = await settlePromise(() =>
        api.contextMenu.show(
          projectMemberMenu(project.memberProjects, sidebarThreads, {
            heading: stardustDisplayText(project.displayName),
            remembered: readDefaultMember(project.sourceProjectKey ?? project.projectKey),
          }),
          {
            x: event.clientX,
            y: event.clientY,
          },
        ),
      );
      if (clickedResult._tag === "Failure") {
        const error = squashAtomCommandFailure(clickedResult);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Could not choose environment"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
        return;
      }
      const clicked = clickedResult.value;
      if (!clicked) {
        return;
      }
      const targetMember = project.memberProjects.find(
        (member) => member.physicalProjectKey === clicked,
      );
      if (!targetMember) {
        return;
      }
      createThreadForProjectMember(targetMember);
    })();
  };

  const attemptArchiveThread = async (threadRef: ScopedThreadRef) => {
    if (!checkTaskPermission(threadRef.environmentId)) return;
    const result = await archiveThread(threadRef);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to archive thread"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
  };

  const cancelRename = () => {
    setRenamingThreadKey(null);
    renamingInputRef.current = null;
  };

  const startThreadRename = (threadKey: string, title: string) => {
    const threadRef = parseScopedThreadKey(threadKey);
    if (!threadRef || !checkTaskPermission(threadRef.environmentId)) return;
    setRenamingThreadKey(threadKey);
    setRenamingTitle(stardustDisplayText(title));
    renamingCommittedRef.current = false;
  };

  const commitRename = async (
    threadRef: ScopedThreadRef,
    newTitle: string,
    originalTitle: string,
  ) => {
    const threadKey = scopedThreadKey(threadRef);
    const finishRename = () => {
      setRenamingThreadKey((current) => {
        if (current !== threadKey) return current;
        renamingInputRef.current = null;
        return null;
      });
    };
    const trimmed = newTitle.trim();
    if (trimmed.length === 0) {
      toastManager.add({
        type: "warning",
        title: uiText("Thread title cannot be empty"),
      });
      finishRename();
      return;
    }
    if (trimmed === stardustDisplayText(originalTitle)) {
      finishRename();
      return;
    }
    const result = await updateThreadMetadata({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        title: trimmed,
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to rename thread"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
    finishRename();
  };

  const closeProjectRenameDialog = () => {
    setProjectRenameTarget(null);
    setProjectRenameTitle("");
  };

  const submitProjectRename = async () => {
    if (!projectRenameTarget) {
      return;
    }
    const trimmed = projectRenameTitle.trim();
    if (trimmed.length === 0) {
      toastManager.add({
        type: "warning",
        title: uiText("Project title cannot be empty"),
      });
      return;
    }
    if (trimmed === stardustDisplayText(projectRenameTarget.title)) {
      closeProjectRenameDialog();
      return;
    }
    const result = await updateProject({
      environmentId: projectRenameTarget.environmentId,
      input: {
        projectId: projectRenameTarget.id,
        title: trimmed,
      },
    });
    if (result._tag === "Success") {
      closeProjectRenameDialog();
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to rename project"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
  };

  const closeProjectGroupingDialog = () => {
    setProjectGroupingTarget(null);
    setProjectGroupingSelection("inherit");
  };

  const saveProjectGroupingPreference = () => {
    if (!projectGroupingTarget) {
      return;
    }
    const overrideKey = deriveProjectGroupingOverrideKey(projectGroupingTarget);
    const nextOverrides = {
      ...projectGroupingSettings.sidebarProjectGroupingOverrides,
    };
    if (projectGroupingSelection === "inherit") {
      delete nextOverrides[overrideKey];
    } else {
      nextOverrides[overrideKey] = projectGroupingSelection;
    }
    void updateSettings({
      sidebarProjectGroupingOverrides: nextOverrides,
    });
    closeProjectGroupingDialog();
  };

  const handleThreadContextMenu = async (
    threadRef: ScopedThreadRef,
    position: {
      x: number;
      y: number;
    },
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const threadKey = scopedThreadKey(threadRef);
    const thread = sidebarThreadByKeyRef.current.get(threadKey) ?? null;
    if (!thread) return;
    const originalProject = allProjects.find(
      (p) => p.environmentId === thread.environmentId && p.id === thread.projectId,
    );
    const threadProject =
      memberProjectByScopedKey.get(
        scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
      ) ??
      (originalProject
        ? {
            ...originalProject,
            physicalProjectKey: derivePhysicalProjectKey(originalProject),
            environmentLabel: null,
          }
        : undefined);
    const threadWorkspacePath =
      thread.worktreePath ?? threadProject?.workspaceRoot ?? project?.workspaceRoot ?? null;
    const canOperateThread = readEnvironmentScope(
      thread.environmentId,
      AuthOrchestrationOperateScope,
    );
    const clicked = await api.contextMenu.show(
      [
        ...(!isMobile
          ? [
              {
                id: "open-in-split-right",
                label: splitWorkbenchText("Open in split right"),
                icon: "columns-2",
              },
              {
                id: "open-in-new-tab",
                label: splitWorkbenchText("Open in new tab"),
                icon: "plus",
              },
            ]
          : []),
        ...(thread.branch
          ? [
              {
                id: "new-thread-on-branch",
                label: uiText("New thread on {0}", { "0": thread.branch }),
              },
            ]
          : []),
        { id: "rename", label: uiText("Rename thread"), disabled: !canOperateThread },
        ...(appAtomRegistry.get(canShareWithGuestAtom(thread.environmentId))
          ? [{ id: "share-guest", label: uiText("Share with guest") }]
          : []),
        { id: "set-category", label: uiText("Change category…") },
        { id: "move-project", label: uiText("Move to project…") },
        ...(useThreadPlacementStore.getState().placements[threadKey]
          ? [{ id: "restore-project", label: uiText("Restore original project grouping") }]
          : []),
        {
          id: "toggle-pin",
          label: thread.pinnedAt ? uiText("Unpin thread") : uiText("Pin thread"),
          disabled: !canOperateThread,
        },
        ...(thread.snoozedUntil
          ? [{ id: "unsnooze", label: uiText("Restore"), disabled: !canOperateThread }]
          : []),
        {
          id: "toggle-done",
          label: thread.settledAt ? uiText("Restore") : uiText("Mark done"),
          disabled:
            !canOperateThread ||
            !threadRuntimeCanArchive(thread.runtime) ||
            thread.hasPendingApprovals ||
            thread.hasPendingUserInput,
        },
        { id: "mark-unread", label: uiText("Mark unread") },
        { id: "copy-path", label: uiText("Copy Path") },
        { id: "copy-thread-id", label: uiText("Copy Thread ID") },
        { id: "project-settings", label: uiText("Project settings") },
        {
          id: "delete",
          label: uiText("Delete"),
          destructive: true,
          icon: "trash",
          disabled: !canOperateThread,
        },
      ],
      position,
    );
    if (clicked === "open-in-split-right") {
      const activePane = getSplitWorkbenchSnapshot().activePaneId ?? PRIMARY_PANE_ID;
      splitPane(activePane, "horizontal", {
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        ...(thread.title ? { title: thread.title } : {}),
      });
      return;
    }
    if (clicked === "open-in-new-tab") {
      const activePane = getSplitWorkbenchSnapshot().activePaneId ?? PRIMARY_PANE_ID;
      const outcome = openTabInPane(
        activePane,
        {
          environmentId: threadRef.environmentId,
          threadId: threadRef.threadId,
          ...(thread.title ? { title: thread.title } : {}),
        },
        { newTab: true },
      );
      if (outcome.navigatePrimaryTo) {
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(
            scopeThreadRef(
              outcome.navigatePrimaryTo.environmentId as EnvironmentId,
              outcome.navigatePrimaryTo.threadId as ThreadId,
            ),
          ),
        });
      }
      return;
    }
    if (clicked === "set-category") {
      openThreadCategoryPicker({ threadKey, title: thread.title });
      return;
    }
    if (clicked === "move-project") {
      threadMove.requestMove(threadKey);
      return;
    }
    if (clicked === "restore-project") {
      threadMove.restore(threadKey);
      return;
    }
    if (clicked === "project-settings") {
      if (threadProject) openMemberSettings(threadProject);
      return;
    }
    if (clicked === "new-thread-on-branch") {
      // Explicit branch carry-over: reuse the thread's worktree when it
      // has one, otherwise its branch on the local checkout.
      const result = await settlePromise(() =>
        handleNewThread(scopeProjectRef(thread.environmentId, thread.projectId), {
          branch: thread.branch,
          worktreePath: thread.worktreePath,
          envMode: thread.worktreePath ? "worktree" : "local",
          startFromOrigin: false,
        }),
      );
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Could not create thread"),
            description: error instanceof Error ? error.message : uiText("An error occurred."),
          }),
        );
      }
      return;
    }
    if (clicked === "rename") {
      startThreadRename(threadKey, thread.title);
      return;
    }
    if (clicked === "share-guest") {
      openGuestShareDialog(threadRef);
      return;
    }
    if (clicked === "toggle-pin") {
      await (thread.pinnedAt ? confirmAndUnpinThread(threadRef) : pinThread(threadRef));
      return;
    }
    if (clicked === "unsnooze") {
      await unsnoozeThread(threadRef);
      return;
    }
    if (clicked === "toggle-done") {
      await (thread.settledAt ? unsettleThread(threadRef) : settleThread(threadRef));
      return;
    }
    if (clicked === "mark-unread") {
      markThreadUnread(threadRef);
      return;
    }
    if (clicked === "copy-path") {
      if (!threadWorkspacePath) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: uiText("Path unavailable"),
            description: uiText("This thread does not have a workspace path to copy."),
          }),
        );
        return;
      }
      copyPathToClipboard(threadWorkspacePath, { path: threadWorkspacePath });
      return;
    }
    if (clicked === "copy-thread-id") {
      copyThreadIdToClipboard(thread.id, { threadId: thread.id });
      return;
    }
    if (clicked !== "delete") return;
    if (!checkTaskPermission(threadRef.environmentId)) return;
    if (appSettingsConfirmThreadDelete) {
      const confirmed = await api.dialogs.confirm(
        [
          uiText('Delete thread "{title}"?', { title: stardustDisplayText(thread.title) }),
          uiText("This permanently clears conversation history for this thread."),
        ].join("\n"),
        { variant: "destructive" },
      );
      if (!confirmed) {
        return;
      }
    }
    if (!checkTaskPermission(threadRef.environmentId)) return;
    const result = await deleteThread(threadRef);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: uiText("Failed to delete thread"),
          description: error instanceof Error ? error.message : uiText("An error occurred."),
        }),
      );
    }
  };

  return {
    appSettingsConfirmThreadArchive,
    globalProjectGroupingMode: projectGroupingSettings.sidebarProjectGroupingMode,
    clearSelection,
    openPrLink,
    renamingThreadKey,
    renamingTitle,
    setRenamingTitle,
    startThreadRename,
    renamingInputRef,
    renamingCommittedRef,
    commitRename,
    cancelRename,
    confirmingArchiveThreadKey,
    setConfirmingArchiveThreadKey,
    confirmArchiveButtonRefs,
    attemptArchiveThread,
    projectRenameTarget,
    projectRenameTitle,
    setProjectRenameTitle,
    canRenameProject,
    closeProjectRenameDialog,
    submitProjectRename,
    projectGroupingTarget,
    projectGroupingSelection,
    setProjectGroupingSelection,
    closeProjectGroupingDialog,
    saveProjectGroupingPreference,
    handleProjectButtonContextMenu,
    handleCreateThreadClick,
    handleThreadClick,
    navigateToThread,
    handleThreadFileDrop,
    handleMultiSelectContextMenu,
    handleThreadContextMenu,
  };
}
