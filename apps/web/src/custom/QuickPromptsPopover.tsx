import {
  CheckIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";

import { useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { resolveThreadActionProjectRef } from "../lib/chatThreadActions";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { Separator } from "../components/ui/separator";
import { useSidebar } from "../components/ui/sidebar";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { useCustomText } from "./i18n/customText";
import { insertTextIntoActiveComposer } from "./activeComposerRegistry";
import {
  addQuickPrompt,
  appendPromptText,
  deleteQuickPrompt,
  resetQuickPrompts,
  updateQuickPrompt,
  usePersonalPreferences,
  type QuickPromptItem,
} from "./personalPreferences";

const RESET_CONFIRM_TIMEOUT_MS = 3500;

type EditorState =
  | { readonly mode: "create" }
  | { readonly mode: "edit"; readonly id: string }
  | null;

interface UndoPromptChange {
  readonly label: string;
  readonly toastId: ReturnType<typeof toastManager.add>;
  readonly applyUndo: () => void;
}

export function QuickPromptsPopover({
  trigger,
  side = "right",
  align = "start",
}: {
  readonly trigger: ReactElement<Record<string, unknown>>;
  readonly side?: "top" | "bottom" | "left" | "right";
  readonly align?: "start" | "center" | "end";
}) {
  const t = useCustomText();
  const { quickPrompts } = usePersonalPreferences();
  const routeTarget = useThreadRouteTarget();
  const { activeDraftThread, activeThread, defaultProjectRef, handleNewThread } =
    useHandleNewThread();
  const { isMobile, setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditorState>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftTag, setDraftTag] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [undoChange, setUndoChange] = useState<UndoPromptChange | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Auto-cancel the two-step reset confirmation after a brief window.
  useEffect(() => {
    if (!confirmingReset) return;
    const timer = window.setTimeout(() => setConfirmingReset(false), RESET_CONFIRM_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [confirmingReset]);

  const clearPendingUndo = (closeToast: boolean) => {
    if (closeToast && undoChange !== null) {
      toastManager.close(undoChange.toastId);
    }
    setUndoChange(null);
  };

  const normalizedQuery = query.trim().toLowerCase();
  const filteredPrompts =
    normalizedQuery.length === 0
      ? quickPrompts
      : quickPrompts.filter(
          (item) =>
            item.title.toLowerCase().includes(normalizedQuery) ||
            item.tag.toLowerCase().includes(normalizedQuery) ||
            item.content.toLowerCase().includes(normalizedQuery),
        );

  const resetEditor = () => {
    setEditor(null);
    setDraftTitle("");
    setDraftTag("");
    setDraftContent("");
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      resetEditor();
      setQuery("");
      setConfirmingReset(false);
      setUndoChange(null);
    }
  };

  const startCreate = () => {
    setConfirmingReset(false);
    setEditor({ mode: "create" });
    setDraftTitle("");
    setDraftTag("");
    setDraftContent("");
  };

  const startEdit = (item: QuickPromptItem) => {
    setConfirmingReset(false);
    setEditor({ mode: "edit", id: item.id });
    setDraftTitle(item.title);
    setDraftTag(item.tag);
    setDraftContent(item.content);
  };

  const handleSaveEditor = () => {
    if (!editor) return;
    clearPendingUndo(true);
    if (editor.mode === "create") {
      const created = addQuickPrompt({
        title: draftTitle,
        tag: draftTag,
        content: draftContent,
      });
      if (!created) return;
      toastManager.add({
        type: "success",
        title: t("Prompt added"),
        description: created.title,
      });
      resetEditor();
      return;
    }

    const updated = updateQuickPrompt(editor.id, {
      title: draftTitle,
      tag: draftTag,
      content: draftContent,
    });
    if (!updated) return;
    toastManager.add({
      type: "success",
      title: t("Prompt updated"),
      description: updated.title,
    });
    resetEditor();
  };

  const registerUndoAction = (
    title: string,
    description: string | undefined,
    undo: () => boolean,
  ) => {
    clearPendingUndo(true);
    let undone = false;
    let toastId: ReturnType<typeof toastManager.add> | null = null;
    const applyUndo = () => {
      if (undone) return;
      undone = true;
      const didUndo = undo();
      if (toastId !== null) {
        toastManager.close(toastId);
      }
      setUndoChange((current) => (current?.toastId === toastId ? null : current));
      if (didUndo) {
        toastManager.add({
          type: "success",
          title: t("Changes undone"),
        });
      }
    };
    toastId = toastManager.add({
      type: "info",
      title,
      ...(description !== undefined ? { description } : {}),
      data: { actionVariant: "outline" },
      actionProps: {
        children: t("Undo"),
        onClick: applyUndo,
      },
    });
    setUndoChange({
      label: description ? `${title} · ${description}` : title,
      toastId,
      applyUndo,
    });
  };

  const handleDelete = (item: QuickPromptItem) => {
    const undo = deleteQuickPrompt(item.id);
    if (!undo) return;
    setConfirmingReset(false);
    if (editor?.mode === "edit" && editor.id === item.id) {
      resetEditor();
    }
    registerUndoAction(t("Prompt deleted"), item.title, undo);
  };

  const handleResetDefaults = () => {
    const undo = resetQuickPrompts();
    setConfirmingReset(false);
    resetEditor();
    setQuery("");
    registerUndoAction(t("Default prompts restored"), undefined, undo);
  };

  const applyPrompt = async (item: QuickPromptItem) => {
    const activeResult = insertTextIntoActiveComposer(item.content);
    if (activeResult.inserted) {
      setOpen(false);
      if (isMobile) setOpenMobile(false);
      toastManager.add({
        type: "success",
        title: t("Inserted into composer"),
        description: item.title,
      });
      return;
    }

    const store = useComposerDraftStore.getState();
    if (routeTarget !== null) {
      const target = routeTarget.kind === "server" ? routeTarget.threadRef : routeTarget.draftId;
      const existingPrompt = store.getComposerDraft(target)?.prompt ?? "";
      store.setPrompt(target, appendPromptText(existingPrompt, item.content));
      setOpen(false);
      if (isMobile) setOpenMobile(false);
      toastManager.add({
        type: "success",
        title: t("Inserted into composer"),
        description: item.title,
      });
      return;
    }

    const projectRef = resolveThreadActionProjectRef({
      activeDraftThread,
      activeThread: activeThread ?? undefined,
      defaultProjectRef,
      handleNewThread,
    });
    if (!projectRef) {
      toastManager.add({
        type: "warning",
        title: t("No project available"),
        description: t("Add a project or open a thread first."),
      });
      return;
    }

    setOpen(false);
    if (isMobile) setOpenMobile(false);
    const opened = await handleNewThread(projectRef, { prompt: item.content });
    if (opened) {
      const currentDraftPrompt =
        useComposerDraftStore.getState().getComposerDraft(opened.draftId)?.prompt ?? "";
      if (!currentDraftPrompt.includes(item.content)) {
        useComposerDraftStore
          .getState()
          .setPrompt(opened.draftId, appendPromptText(currentDraftPrompt, item.content));
      }
      toastManager.add({
        type: "success",
        title: t("Created draft with prompt"),
        description: item.title,
      });
    }
  };

  const canSave = draftTitle.trim().length > 0 && draftContent.trim().length > 0;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={trigger} />
      <PopoverPopup side={side} align={align} width="md" padding="compact">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <PopoverTitle>{t("Quick prompts")}</PopoverTitle>
            <span className="text-2xs tabular-nums text-muted-foreground">
              {quickPrompts.length}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {confirmingReset ? (
              <>
                <Button size="xs" variant="ghost" onClick={() => setConfirmingReset(false)}>
                  {t("Cancel")}
                </Button>
                <Button size="xs" variant="destructive" onClick={handleResetDefaults}>
                  {t("Confirm reset?")}
                </Button>
              </>
            ) : (
              <>
                {editor === null ? (
                  <Button size="xs" variant="ghost" onClick={startCreate}>
                    <PlusIcon />
                    <span>{t("Add")}</span>
                  </Button>
                ) : null}
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Reset default prompts")}
                  title={t("Reset default prompts")}
                  onClick={() => setConfirmingReset(true)}
                >
                  <RotateCcwIcon />
                </Button>
              </>
            )}
          </div>
        </div>

        {undoChange !== null ? (
          <div
            role="status"
            className="mt-2 flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-xs text-foreground"
          >
            <span className="min-w-0 truncate">{undoChange.label}</span>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="xs" variant="outline" onClick={undoChange.applyUndo}>
                <Undo2Icon />
                <span>{t("Undo")}</span>
              </Button>
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={t("Cancel")}
                onClick={() => clearPendingUndo(false)}
              >
                <XIcon />
              </Button>
            </div>
          </div>
        ) : null}

        {editor !== null ? (
          <div className="mt-2.5 flex flex-col gap-2">
            <div className="flex items-center gap-1.5">
              <Input
                size="compact"
                className="min-w-0 flex-1"
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.currentTarget.value)}
                placeholder={t("Prompt title placeholder")}
                aria-label={t("Prompt title")}
              />
              <Input
                size="compact"
                className="w-20 shrink-0"
                value={draftTag}
                onChange={(event) => setDraftTag(event.currentTarget.value)}
                placeholder={t("Tag")}
                aria-label={t("Prompt tag")}
              />
            </div>
            <Textarea
              size="sm"
              rows={4}
              value={draftContent}
              onChange={(event) => setDraftContent(event.currentTarget.value)}
              placeholder={t("Prompt content placeholder")}
              aria-label={t("Prompt content")}
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button size="xs" variant="ghost" onClick={resetEditor}>
                {t("Cancel")}
              </Button>
              <Button size="xs" variant="default" disabled={!canSave} onClick={handleSaveEditor}>
                <CheckIcon />
                <span>{editor.mode === "create" ? t("Add prompt") : t("Save changes")}</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-2">
            <div className="relative flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Input
                  size="compact"
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  placeholder={t("Search prompts placeholder")}
                  aria-label={t("Search quick prompts")}
                />
              </div>
              {query.length > 0 ? (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Clear prompt search")}
                  onClick={() => setQuery("")}
                >
                  <XIcon />
                </Button>
              ) : (
                <SearchIcon
                  aria-hidden
                  className="pointer-events-none mr-1 size-3.5 shrink-0 text-muted-foreground"
                />
              )}
            </div>

            <Separator />

            {filteredPrompts.length > 0 ? (
              <ul className="flex max-h-68 flex-col gap-1 overflow-y-auto pr-0.5">
                {filteredPrompts.map((item) => (
                  <li
                    key={item.id}
                    className="group flex items-start gap-1 rounded-md border border-border/60 p-1 transition-colors hover:bg-accent/50"
                  >
                    <button
                      type="button"
                      onClick={() => void applyPrompt(item)}
                      className="min-w-0 flex-1 cursor-pointer rounded-sm px-1.5 py-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate text-xs font-medium text-foreground">
                          {item.title}
                        </span>
                        {item.tag.length > 0 ? (
                          <Badge size="sm" variant="secondary" className="shrink-0">
                            {item.tag}
                          </Badge>
                        ) : null}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-2xs text-muted-foreground">
                        {item.content}
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 pt-0.5 opacity-75 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                      <Button
                        size="icon-micro"
                        variant="ghost-muted"
                        aria-label={t("Edit {title}", { title: item.title })}
                        title={t("Edit prompt")}
                        onClick={() => startEdit(item)}
                      >
                        <PencilIcon />
                      </Button>
                      <Button
                        size="icon-micro"
                        variant="ghost-destructive"
                        aria-label={t("Delete {title}", { title: item.title })}
                        title={t("Delete prompt")}
                        onClick={() => handleDelete(item)}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-col items-center gap-2 py-5 text-center">
                <p className="text-xs text-muted-foreground">
                  {quickPrompts.length === 0
                    ? t("No quick prompts yet")
                    : t("No matching prompts found")}
                </p>
                {quickPrompts.length === 0 ? (
                  <Button size="xs" variant="outline" onClick={handleResetDefaults}>
                    {t("Reset default prompts")}
                  </Button>
                ) : (
                  <Button size="xs" variant="ghost" onClick={() => setQuery("")}>
                    {t("Clear search")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </PopoverPopup>
    </Popover>
  );
}
