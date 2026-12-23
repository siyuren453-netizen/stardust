import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { useRouter } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Code2Icon,
  FolderIcon,
  FolderInputIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  MessageCircleIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Menu,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useSidebar } from "../components/ui/sidebar";
import { cn } from "../lib/utils";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import { useErgonomicsText } from "./i18n/ergonomicsText";
import {
  assignThreadToChatFolder,
  createChatSpaceFolder,
  deleteChatSpaceFolder,
  groupThreadsForChatSpace,
  renameChatSpaceFolder,
  resolveChatSpaceFolderDisplayName,
  setActiveWorkspaceSpace,
  toggleChatSpaceFolderCollapsed,
  useWorkspaceSpaces,
  type ChatSpaceFolder,
} from "./workspaceSpaces";

function threadShellKey(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function threadSortTimestamp(thread: EnvironmentThreadShell): number {
  const updated = Date.parse(thread.updatedAt);
  if (Number.isFinite(updated)) return updated;
  const created = Date.parse(thread.createdAt);
  return Number.isFinite(created) ? created : 0;
}

export function WorkspaceSpaceSegmentedBar() {
  const spaces = useWorkspaceSpaces();
  const { t } = useErgonomicsText();

  if (!spaces.enabled) {
    return null;
  }

  return (
    <div
      role="tablist"
      aria-label={t("Workspace space switcher")}
      data-slot="workspace-space-switcher"
      className="mt-1 mb-1.5 grid h-8 grid-cols-2 items-center gap-0.5 rounded-lg bg-(--glimmer-seg) p-0.5"
    >
      <SharedTooltipTrigger
        label={t("Switch to code space")}
        side="bottom"
        render={
          <button
            type="button"
            role="tab"
            aria-selected={spaces.activeSpace === "code"}
            onClick={() => setActiveWorkspaceSpace("code")}
            className={cn(
              "flex h-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-stardust-body leading-none outline-none transition-colors duration-(--motion-hover) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              spaces.activeSpace === "code"
                ? "bg-(--glimmer-pick) font-medium text-sidebar-foreground shadow-xs/5 dark:bg-(--glimmer-seg-on)"
                : "bg-transparent text-(--glimmer-t2) hover:text-sidebar-foreground",
            )}
          />
        }
      >
        <Code2Icon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{t("Code space")}</span>
      </SharedTooltipTrigger>

      <SharedTooltipTrigger
        label={t("Switch to chat space")}
        side="bottom"
        render={
          <button
            type="button"
            role="tab"
            aria-selected={spaces.activeSpace === "chat"}
            onClick={() => setActiveWorkspaceSpace("chat")}
            className={cn(
              "flex h-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-stardust-body leading-none outline-none transition-colors duration-(--motion-hover) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              spaces.activeSpace === "chat"
                ? "bg-(--glimmer-pick) font-medium text-sidebar-foreground shadow-xs/5 dark:bg-(--glimmer-seg-on)"
                : "bg-transparent text-(--glimmer-t2) hover:text-sidebar-foreground",
            )}
          />
        }
      >
        <MessageCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">{t("Chat space")}</span>
      </SharedTooltipTrigger>
    </div>
  );
}

interface ChatSpaceThreadRowProps {
  readonly thread: EnvironmentThreadShell;
  readonly projectTitle?: string | null;
  readonly active: boolean;
  readonly folders: readonly ChatSpaceFolder[];
  readonly currentFolderId: string | null;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}

function ChatSpaceThreadRow({
  thread,
  projectTitle,
  active,
  folders,
  currentFolderId,
  onOpen,
}: ChatSpaceThreadRowProps) {
  const { locale, t } = useErgonomicsText();
  const key = threadShellKey(thread);
  const title = thread.title.trim() || t("Untitled chat");

  return (
    <li className="group/chat-row flex min-w-0 items-center gap-1">
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => onOpen(thread)}
        className={cn(
          "flex min-h-7.5 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-stardust-body leading-4.5 outline-none transition-colors duration-(--motion-hover) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
          active
            ? "bg-(--shell-selected-row) font-medium text-sidebar-foreground"
            : "text-sidebar-foreground hover:bg-sidebar-row-hover",
        )}
      >
        <MessageCircleIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-sidebar-muted-foreground"
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="min-w-0 truncate">{title}</span>
          {projectTitle ? (
            <span
              data-chat-space-project=""
              className="min-w-0 truncate text-xs leading-4 font-normal text-sidebar-muted-foreground"
            >
              {projectTitle}
            </span>
          ) : null}
        </span>
      </button>

      <Menu>
        <SharedTooltipTrigger
          label={t("Move to folder")}
          side="right"
          render={
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={t("Move to folder")}
                />
              }
            />
          }
        >
          <FolderInputIcon aria-hidden="true" />
        </SharedTooltipTrigger>
        <MenuPopup side="right" align="start">
          <MenuGroupLabel>{t("Move to folder")}</MenuGroupLabel>
          {folders.length === 0 ? (
            <MenuItem disabled>{t("No folders yet")}</MenuItem>
          ) : (
            folders.map((folder) => (
              <MenuItem key={folder.id} onClick={() => assignThreadToChatFolder(key, folder.id)}>
                <FolderIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {resolveChatSpaceFolderDisplayName(folder, locale)}
                </span>
                {currentFolderId === folder.id ? (
                  <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                ) : null}
              </MenuItem>
            ))
          )}
          {currentFolderId !== null ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => assignThreadToChatFolder(key, null)}>
                <FolderMinusIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span>{t("Remove from folder")}</span>
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
    </li>
  );
}

interface WorkspaceChatSpaceViewProps {
  readonly activeThreadKey: string | null;
  readonly onNewChat: () => void;
}

export function WorkspaceChatSpaceView({
  activeThreadKey,
  onNewChat,
}: WorkspaceChatSpaceViewProps) {
  const { locale, t } = useErgonomicsText();
  const spaces = useWorkspaceSpaces();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const projectTitleByKey = new Map(
    projects.map((project) => {
      const display = stardustDisplayText(project.title).trim();
      return [`${project.environmentId}:${project.id}`, display] as const;
    }),
  );
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();

  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingFolderName, setRenamingFolderName] = useState("");
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [uncategorizedCollapsed, setUncategorizedCollapsed] = useState(false);

  const visibleThreads = threads
    .filter(
      (thread) =>
        thread.archivedAt === null &&
        !(
          (thread.assistantProfile !== undefined || thread.assistantConversationOf !== undefined) &&
          thread.delegatedFrom == null &&
          thread.lineage?.relationshipToParent !== "subagent" &&
          thread.lineage?.sideChat !== true
        ),
    )
    .toSorted((left, right) => threadSortTimestamp(right) - threadSortTimestamp(left));

  const grouped = groupThreadsForChatSpace(visibleThreads, threadShellKey, spaces);

  const handleOpenThread = (thread: EnvironmentThreadShell) => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };

  const handleCreateFolderSubmit = () => {
    const created = createChatSpaceFolder(newFolderName);
    if (!created) return;
    setNewFolderName("");
    setCreatingFolder(false);
  };

  const handleRenameSubmit = (folderId: string) => {
    const updated = renameChatSpaceFolder(folderId, renamingFolderName);
    if (!updated) return;
    setRenamingFolderId(null);
    setRenamingFolderName("");
  };

  return (
    <div data-slot="workspace-chat-space" className="flex flex-col gap-2 px-1 py-1">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onNewChat}
          className="flex h-7.5 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-(--glimmer-seg) px-2 text-stardust-body font-medium text-sidebar-foreground outline-none transition-colors duration-(--motion-hover) hover:bg-(--glimmer-seg-on) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{t("New chat")}</span>
        </button>

        <SharedTooltipTrigger
          label={t("New folder")}
          side="bottom"
          render={
            <Button
              type="button"
              size="icon-xs"
              variant={creatingFolder ? "secondary" : "ghost-muted"}
              aria-label={t("New folder")}
              aria-expanded={creatingFolder}
              onClick={() => {
                setCreatingFolder((open) => !open);
                setNewFolderName("");
              }}
            />
          }
        >
          <FolderPlusIcon aria-hidden="true" className="size-3.5" />
        </SharedTooltipTrigger>
      </div>

      {creatingFolder ? (
        <div className="flex items-center gap-1 rounded-md border border-sidebar-border/70 bg-sidebar-control-surface p-1.5">
          <div className="min-w-0 flex-1">
            <Input
              size="sm"
              aria-label={t("Folder name")}
              placeholder={t("Folder name placeholder")}
              value={newFolderName}
              onChange={(event) => setNewFolderName(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleCreateFolderSubmit();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setCreatingFolder(false);
                  setNewFolderName("");
                }
              }}
            />
          </div>
          <SharedTooltipTrigger
            label={t("Create")}
            side="top"
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="secondary"
                aria-label={t("Create")}
                disabled={newFolderName.trim().length === 0}
                onClick={handleCreateFolderSubmit}
              />
            }
          >
            <CheckIcon aria-hidden="true" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={t("Cancel")}
            side="top"
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={t("Cancel")}
                onClick={() => {
                  setCreatingFolder(false);
                  setNewFolderName("");
                }}
              />
            }
          >
            <XIcon aria-hidden="true" />
          </SharedTooltipTrigger>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        {grouped.folders.map(({ folder, threads: folderThreads }) => {
          const isRenaming = renamingFolderId === folder.id;
          const isConfirmingDelete = confirmDeleteFolderId === folder.id;
          return (
            <section key={folder.id} className="flex flex-col gap-0.5">
              {isRenaming ? (
                <div className="flex items-center gap-1 rounded-md border border-sidebar-border/70 bg-sidebar-control-surface p-1">
                  <div className="min-w-0 flex-1">
                    <Input
                      size="sm"
                      aria-label={t("Rename folder")}
                      value={renamingFolderName}
                      onChange={(event) => setRenamingFolderName(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Enter") {
                          event.preventDefault();
                          handleRenameSubmit(folder.id);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          setRenamingFolderId(null);
                          setRenamingFolderName("");
                        }
                      }}
                    />
                  </div>
                  <SharedTooltipTrigger
                    label={t("Save")}
                    side="top"
                    render={
                      <Button
                        type="button"
                        size="icon-micro"
                        variant="secondary"
                        aria-label={t("Save")}
                        disabled={renamingFolderName.trim().length === 0}
                        onClick={() => handleRenameSubmit(folder.id)}
                      />
                    }
                  >
                    <CheckIcon aria-hidden="true" />
                  </SharedTooltipTrigger>
                  <SharedTooltipTrigger
                    label={t("Cancel")}
                    side="top"
                    render={
                      <Button
                        type="button"
                        size="icon-micro"
                        variant="ghost-muted"
                        aria-label={t("Cancel")}
                        onClick={() => {
                          setRenamingFolderId(null);
                          setRenamingFolderName("");
                        }}
                      />
                    }
                  >
                    <XIcon aria-hidden="true" />
                  </SharedTooltipTrigger>
                </div>
              ) : (
                <div className="group/folder flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-sidebar-row-hover">
                  <button
                    type="button"
                    aria-expanded={!folder.collapsed}
                    onClick={() => toggleChatSpaceFolderCollapsed(folder.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-0.5 text-left text-xs font-medium text-sidebar-foreground outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {folder.collapsed ? (
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-sidebar-muted-foreground"
                      />
                    ) : (
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-sidebar-muted-foreground"
                      />
                    )}
                    <FolderIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-sidebar-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {resolveChatSpaceFolderDisplayName(folder, locale)}
                    </span>
                    <span className="shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground">
                      {folderThreads.length}
                    </span>
                  </button>

                  {isConfirmingDelete ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        type="button"
                        size="micro"
                        variant="destructive"
                        onClick={() => {
                          deleteChatSpaceFolder(folder.id);
                          setConfirmDeleteFolderId(null);
                        }}
                      >
                        {t("Delete")}
                      </Button>
                      <Button
                        type="button"
                        size="icon-micro"
                        variant="ghost-muted"
                        aria-label={t("Cancel")}
                        onClick={() => setConfirmDeleteFolderId(null)}
                      >
                        <XIcon aria-hidden="true" />
                      </Button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/folder:opacity-100 focus-within:opacity-100">
                      <SharedTooltipTrigger
                        label={t("Rename folder")}
                        side="top"
                        render={
                          <Button
                            type="button"
                            size="icon-micro"
                            variant="ghost-muted"
                            aria-label={t("Rename folder")}
                            onClick={() => {
                              setConfirmDeleteFolderId(null);
                              setRenamingFolderId(folder.id);
                              setRenamingFolderName(
                                resolveChatSpaceFolderDisplayName(folder, locale),
                              );
                            }}
                          />
                        }
                      >
                        <PencilIcon aria-hidden="true" />
                      </SharedTooltipTrigger>

                      <SharedTooltipTrigger
                        label={t("Delete folder")}
                        side="top"
                        render={
                          <Button
                            type="button"
                            size="icon-micro"
                            variant="ghost-destructive"
                            aria-label={t("Delete folder")}
                            onClick={() => {
                              setRenamingFolderId(null);
                              setConfirmDeleteFolderId(folder.id);
                            }}
                          />
                        }
                      >
                        <Trash2Icon aria-hidden="true" />
                      </SharedTooltipTrigger>
                    </div>
                  )}
                </div>
              )}

              {!folder.collapsed ? (
                folderThreads.length > 0 ? (
                  <ul className="flex flex-col gap-0.5 pl-3">
                    {folderThreads.map((thread) => {
                      const key = threadShellKey(thread);
                      return (
                        <ChatSpaceThreadRow
                          key={key}
                          thread={thread}
                          projectTitle={
                            projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ||
                            null
                          }
                          active={key === activeThreadKey}
                          folders={spaces.folders}
                          currentFolderId={folder.id}
                          onOpen={handleOpenThread}
                        />
                      );
                    })}
                  </ul>
                ) : (
                  <p className="py-1 pl-6 text-2xs text-sidebar-muted-foreground">
                    {t("No threads in folder")}
                  </p>
                )
              ) : null}
            </section>
          );
        })}

        <section className="mt-1 flex flex-col gap-0.5 border-t border-sidebar-border/50 pt-2">
          <button
            type="button"
            aria-expanded={!uncategorizedCollapsed}
            onClick={() => setUncategorizedCollapsed((collapsed) => !collapsed)}
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-left text-2xs font-medium text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {uncategorizedCollapsed ? (
              <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
            ) : (
              <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
            )}
            <span className="min-w-0 flex-1 truncate">{t("Uncategorized chats")}</span>
            <span className="shrink-0 tabular-nums">{grouped.uncategorized.length}</span>
          </button>

          {!uncategorizedCollapsed ? (
            grouped.uncategorized.length > 0 ? (
              <ul className="flex flex-col gap-0.5">
                {grouped.uncategorized.map((thread) => {
                  const key = threadShellKey(thread);
                  return (
                    <ChatSpaceThreadRow
                      key={key}
                      thread={thread}
                      projectTitle={
                        projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) || null
                      }
                      active={key === activeThreadKey}
                      folders={spaces.folders}
                      currentFolderId={null}
                      onOpen={handleOpenThread}
                    />
                  );
                })}
              </ul>
            ) : visibleThreads.length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-sidebar-muted-foreground">
                {t("No chats yet")}
              </p>
            ) : (
              <p className="px-2 py-1 text-2xs text-sidebar-muted-foreground">
                {t("No threads in folder")}
              </p>
            )
          ) : null}
        </section>
      </div>
    </div>
  );
}
