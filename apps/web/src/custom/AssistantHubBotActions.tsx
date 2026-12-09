import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  AssistantPreset,
  EnvironmentId,
  RuntimeMode,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { AssistantAvatar, clearBotGaze, updateBotGazeFromPointer } from "./AssistantAvatar";
import { AssistantProfileForm } from "./AssistantSettingsDialog";
import { botThreadParams, useDeleteBot, type useCreateBotThread } from "./botConversations";
import { botHomeClient } from "./botHomeClient";
import { useAssistantText } from "./i18n/assistantText";

const ASSISTANT_SHORTCUT_CLASS =
  "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground outline-none hover:bg-(--glimmer-hover) hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

const BotTemplatesDialog = lazy(() =>
  import("./BotTemplatesDialog").then(({ BotTemplatesDialog }) => ({
    default: BotTemplatesDialog,
  })),
);
const BotImportDialog = lazy(() =>
  import("./BotImportDialog").then(({ BotImportDialog }) => ({ default: BotImportDialog })),
);

export function AssistantRowActions({
  assistant,
  history,
  thread,
  botHomeId,
  canOperate,
  onDeleted,
}: {
  assistant: EnvironmentThreadShell;
  history: readonly EnvironmentThreadShell[];
  thread: EnvironmentThreadShell;
  botHomeId?: string | undefined;
  canOperate: boolean;
  onDeleted?: (() => void) | undefined;
}) {
  const t = useAssistantText();
  const navigate = useNavigate();
  const { deletingId, deleteBot } = useDeleteBot();
  const params = botThreadParams(thread);
  return (
    <div className="flex shrink-0 items-center">
      <SharedTooltipTrigger
        label={t("Full conversation")}
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={t("Full conversation")}
            render={<Link to="/$environmentId/$threadId" params={params} />}
          />
        }
      >
        <ExternalLinkIcon />
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        label={t("Bot Home")}
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={t("Bot Home")}
            render={<Link to="/$environmentId/$threadId" params={params} hash="bot-home" />}
          />
        }
      >
        <PanelRightIcon />
      </SharedTooltipTrigger>
      {canOperate ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={`${t("More actions")} · ${assistant.title}`}
                disabled={deletingId === assistant.id}
              />
            }
          >
            <MoreHorizontalIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem
              onClick={() =>
                void navigate({
                  to: "/bots/$assistantId/settings",
                  params: { assistantId: assistant.id },
                  search: { host: assistant.environmentId },
                })
              }
            >
              <PencilIcon />
              {t("Edit settings")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              variant="destructive"
              disabled={deletingId === assistant.id}
              onClick={() =>
                void deleteBot(assistant, {
                  history,
                  botHomeId,
                  onDeleted,
                })
              }
            >
              <Trash2Icon />
              {t("Delete assistant")}
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

export function QuickAddPresetRow({
  preset,
  name,
  role,
  added,
  disabled,
  onAdd,
}: {
  preset: AssistantPreset;
  name: string;
  role: string;
  added: boolean;
  disabled: boolean;
  onAdd: (preset: AssistantPreset) => void;
}) {
  const t = useAssistantText();
  const rowRef = useRef<HTMLButtonElement | null>(null);
  return (
    <button
      ref={rowRef}
      type="button"
      disabled={disabled}
      onClick={() => onAdd(preset)}
      onPointerMove={(event) => {
        if (!disabled) {
          updateBotGazeFromPointer(rowRef.current, event.clientX, event.clientY);
        }
      }}
      onPointerLeave={() => clearBotGaze(rowRef.current)}
      className={cn(
        "group/preset flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 text-start outline-none transition-colors duration-(--motion-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        disabled
          ? "cursor-default text-muted-foreground/55 opacity-60"
          : "cursor-pointer text-foreground/90 hover:bg-(--glimmer-hover) hover:text-foreground",
      )}
    >
      <AssistantAvatar preset={preset} size="sm" hideStatusDot />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block truncate text-xs leading-tight font-medium">{name}</span>
        <span className="block truncate text-xs leading-tight text-muted-foreground">{role}</span>
      </span>
      {added ? (
        <>
          <CheckIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="sr-only">{t("Added")}</span>
        </>
      ) : (
        <PlusIcon
          className="size-3.5 shrink-0 text-muted-foreground/65 transition-colors duration-(--motion-hover) group-hover/preset:text-foreground"
          aria-hidden
        />
      )}
    </button>
  );
}

export function AssistantHubPresetPopover({
  open,
  hidden,
  onOpenChange,
  hasAvailablePresets,
  children,
}: {
  open: boolean;
  hidden: boolean;
  onOpenChange: (open: boolean) => void;
  hasAvailablePresets: boolean;
  children: ReactNode;
}) {
  const t = useAssistantText();
  return (
    <Popover open={open && !hidden} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={t("Add specialist")}
            className={cn(
              ASSISTANT_SHORTCUT_CLASS,
              "cursor-pointer",
              open && "bg-(--glimmer-pick-desk) text-foreground",
            )}
          />
        }
      >
        <PlusIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{t("Add specialist")}</span>
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" width="sm" padding="compact" sideOffset={8}>
        <div className="space-y-1">
          <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
            {hasAvailablePresets ? t("Add specialist") : t("All specialists added")}
          </div>
          <div className="flex flex-col gap-0.5">{children}</div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function AssistantHubBotLibrary({
  environmentId,
  hidden,
  canCreate,
  layout = "topbar",
}: {
  environmentId: EnvironmentId;
  hidden: boolean;
  canCreate: boolean;
  layout?: "topbar" | "sidebar" | "inline";
}) {
  const t = useAssistantText();
  const [botDialog, setBotDialog] = useState<"templates" | "import" | null>(null);
  if (hidden) return null;
  const close = () => setBotDialog(null);
  return (
    <>
      {layout === "sidebar" ? (
        <>
          <button
            type="button"
            disabled={!canCreate}
            onClick={() => setBotDialog("templates")}
            className={cn(
              ASSISTANT_SHORTCUT_CLASS,
              canCreate ? "cursor-pointer" : "cursor-default opacity-50",
            )}
          >
            <LayoutGridIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{t("24 Bot templates")}</span>
          </button>
          <button
            type="button"
            disabled={!canCreate}
            onClick={() => setBotDialog("import")}
            className={cn(
              ASSISTANT_SHORTCUT_CLASS,
              canCreate ? "cursor-pointer" : "cursor-default opacity-50",
            )}
          >
            <DownloadIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{t("Import from another app")}</span>
          </button>
        </>
      ) : layout === "inline" ? (
        <div className="flex flex-wrap items-center justify-center gap-2 sm:hidden">
          <Button
            size="sm"
            variant="outline"
            disabled={!canCreate}
            onClick={() => setBotDialog("templates")}
          >
            <LayoutGridIcon />
            <span>{t("24 Bot templates")}</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canCreate}
            onClick={() => setBotDialog("import")}
          >
            <DownloadIcon />
            <span>{t("Import from another app")}</span>
          </Button>
        </div>
      ) : (
        <>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!canCreate}
            className="hidden sm:inline-flex"
            onClick={() => setBotDialog("templates")}
          >
            <LayoutGridIcon />
            <span>{t("24 Bot templates")}</span>
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!canCreate}
            className="hidden sm:inline-flex"
            onClick={() => setBotDialog("import")}
          >
            <DownloadIcon />
            <span>{t("Import from another app")}</span>
          </Button>
        </>
      )}
      {botDialog === "templates" && (
        <Suspense fallback={null}>
          <BotTemplatesDialog environmentId={environmentId} onClose={close} />
        </Suspense>
      )}
      {botDialog === "import" && (
        <Suspense fallback={null}>
          <BotImportDialog environmentId={environmentId} onClose={close} />
        </Suspense>
      )}
    </>
  );
}

export function AssistantHubCreateDialog({
  environmentId,
  canCreateButler,
  runtimeMode,
  createAssistant,
  onCreated,
  onClose,
}: {
  environmentId: EnvironmentId;
  canCreateButler: boolean;
  runtimeMode: RuntimeMode;
  createAssistant: ReturnType<typeof useCreateBotThread>;
  onCreated: (ref: ScopedThreadRef) => void;
  onClose: () => void;
}) {
  const t = useAssistantText();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{t("New assistant")}</DialogTitle>
        </DialogHeader>
        <AssistantProfileForm
          key={environmentId}
          environmentId={environmentId}
          canCreateButler={canCreateButler}
          pickMascot
          canSave
          onClose={onClose}
          onSave={async (draft) => {
            const ref = await createAssistant(environmentId, draft, runtimeMode);
            if (!ref) return;
            if (draft.avatar) {
              const api = botHomeClient(environmentId);
              try {
                const bot = await api.byThread(ref.threadId);
                if (bot) await api.save(bot.id, { avatar: draft.avatar });
              } catch {
                toastManager.add({ type: "error", title: t("Could not save Bot Home") });
              }
            }
            onCreated(ref);
          }}
        />
      </DialogPopup>
    </Dialog>
  );
}
