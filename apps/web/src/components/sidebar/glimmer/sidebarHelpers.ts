import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ResolvedKeybindingsConfig,
  type SidebarProjectGroupingMode,
} from "@t3tools/contracts";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { uiText } from "~/i18n";
import { shortcutLabelForCommand, threadJumpCommandForIndex } from "../../../keybindings";
import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../../sidebarProjectGrouping";
import { readEnvironmentScope } from "../../../state/session";
import { ORCHESTRATION_OPERATE_DENIED_MESSAGE } from "../../../state/use-orchestration-command";
import { useThreadSelectionStore } from "../../../threadSelectionStore";
import { legacyProjectCwdPreferenceKey } from "../../../uiStateStore";
import {
  shouldClearThreadSelectionOnMouseDown,
  type ThreadStatusPillKind,
} from "../../LegacySidebar.logic";
import type { SidebarGlyphStatus } from "../../shell/AgentStatusMark";
import { stackedThreadToast, toastManager } from "../../ui/toast";

export const EMPTY_THREAD_JUMP_LABELS: ReadonlyMap<string, string> = new Map<string, string>();

export const PROJECT_GROUPING_MODE_LABELS: Record<SidebarProjectGroupingMode, string> = {
  get repository() {
    return uiText("Group by repository");
  },
  get repository_path() {
    return uiText("Group by repository path");
  },
  get separate() {
    return uiText("Keep separate");
  },
};

export const SIDEBAR_ICON_ACTION_BUTTON_CLASS =
  "inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-icon-muted transition-colors hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";

export function groupByMachine<T extends { environmentId: EnvironmentId }>(projects: readonly T[]) {
  const groups = new Map<EnvironmentId, T[]>();
  for (const project of projects) {
    const group = groups.get(project.environmentId);
    if (group) group.push(project);
    else groups.set(project.environmentId, [project]);
  }
  return groups;
}

export function resolveLegacyProjectGlyphStatus(kind: ThreadStatusPillKind): SidebarGlyphStatus {
  if (kind === "failed") return "error";
  if (kind === "working" || kind === "connecting") return "running";
  if (
    kind === "pending_approval" ||
    kind === "awaiting_input" ||
    kind === "guest_request" ||
    kind === "waiting" ||
    kind === "plan_ready"
  ) {
    return "waiting";
  }
  return "unread";
}

export function isAssistantHubOnlyThread(thread: {
  readonly assistantProfile?: unknown;
  readonly assistantConversationOf?: unknown;
  readonly delegatedFrom?: unknown;
  readonly lineage?:
    | {
        readonly relationshipToParent?: string | null | undefined;
        readonly sideChat?: boolean | undefined;
      }
    | null
    | undefined;
}): boolean {
  return (
    (thread.assistantProfile !== undefined || thread.assistantConversationOf !== undefined) &&
    thread.delegatedFrom == null &&
    thread.lineage?.relationshipToParent !== "subagent" &&
    thread.lineage?.sideChat !== true
  );
}

export function formatProjectMemberActionLabel(
  member: SidebarProjectGroupMember,
  groupedProjectCount: number,
): string {
  if (groupedProjectCount <= 1) {
    return member.title;
  }
  return member.environmentLabel
    ? `${stardustDisplayText(member.title)} · ${member.environmentLabel}: ${member.workspaceRoot}`
    : `${stardustDisplayText(member.title)}: ${member.workspaceRoot}`;
}

export function projectExpansionPreferenceKeys(project: SidebarProjectSnapshot): string[] {
  if (project.providerLabel) return [project.projectKey];
  return [
    project.projectKey,
    ...project.memberProjects.map((member) => member.physicalProjectKey),
    ...project.memberProjects.map((member) => legacyProjectCwdPreferenceKey(member.workspaceRoot)),
  ];
}

export function projectGroupingModeDescription(mode: SidebarProjectGroupingMode): string {
  switch (mode) {
    case "repository":
      return uiText("Projects from the same repository share one sidebar row.");
    case "repository_path":
      return uiText("Projects group only when both the repository and repo-relative path match.");
    case "separate":
      return uiText("Every project path gets its own sidebar row.");
  }
}

export function buildThreadJumpLabelMap(input: {
  keybindings: ResolvedKeybindingsConfig;
  platform: string;
  terminalOpen: boolean;
  previewOpen: boolean;
  threadJumpCommandByKey: ReadonlyMap<
    string,
    NonNullable<ReturnType<typeof threadJumpCommandForIndex>>
  >;
}): ReadonlyMap<string, string> {
  if (input.threadJumpCommandByKey.size === 0) {
    return EMPTY_THREAD_JUMP_LABELS;
  }
  const shortcutLabelOptions = {
    platform: input.platform,
    context: {
      terminalFocus: false,
      terminalOpen: input.terminalOpen,
      previewFocus: false,
      previewOpen: input.previewOpen,
    },
  } as const;
  const mapping = new Map<string, string>();
  for (const [threadKey, command] of input.threadJumpCommandByKey) {
    const label = shortcutLabelForCommand(input.keybindings, command, shortcutLabelOptions);
    if (label) {
      mapping.set(threadKey, label);
    }
  }
  return mapping.size > 0 ? mapping : EMPTY_THREAD_JUMP_LABELS;
}

export function workspaceBasename(workspacePath: string | null): string | null {
  if (!workspacePath) return null;
  const trimmed = workspacePath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return null;
  const segments = trimmed.split(/[\\/]/).filter(Boolean);
  return segments.at(-1) ?? null;
}

export function checkTaskPermission(environmentId: EnvironmentId): boolean {
  if (readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return true;
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: uiText("Action unavailable"),
      description: ORCHESTRATION_OPERATE_DENIED_MESSAGE,
    }),
  );
  return false;
}

export function clearThreadSelectionOnOutsideMouseDown(event: globalThis.MouseEvent) {
  const selection = useThreadSelectionStore.getState();
  if (
    selection.hasSelection() &&
    shouldClearThreadSelectionOnMouseDown(event.target instanceof HTMLElement ? event.target : null)
  ) {
    selection.clearSelection();
  }
}
