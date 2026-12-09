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
  ExternalLinkIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef } from "react";
import { Button } from "../components/ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { AssistantAvatar, clearBotGaze, updateBotGazeFromPointer } from "./AssistantAvatar";
import { AssistantProfileForm } from "./AssistantSettingsDialog";
import { botThreadParams, useDeleteBot, type useCreateBotThread } from "./botConversations";
import { botHomeClient } from "./botHomeClient";
import { useAssistantText } from "./i18n/assistantText";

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
