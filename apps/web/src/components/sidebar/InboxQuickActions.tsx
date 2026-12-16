import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AlarmClockIcon,
  ArchiveIcon,
  CheckIcon,
  EllipsisIcon,
  MailIcon,
  SquareIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { type MouseEvent as ReactMouseEvent, type ReactNode, useState } from "react";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useUiText } from "../../i18n/useUiText";
import { uiText } from "../../i18n";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { pickSnoozePreset, resolveSnoozePresets } from "../Sidebar.snooze";
import { SidebarStatusGlyph, type SidebarGlyphStatus } from "../shell/AgentStatusMark";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * V12 hover actions for the "needs my attention" and "working" lists: finish, stop or open a
 * thread without visiting it first. `finished` rows are cleared by `onDone` (seen / acknowledged).
 */
export type InboxQuickMode = "finished" | "needs-you" | "running" | "done";

function reportFailure(title: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
  const error = squashAtomCommandFailure(result);
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : uiText("An error occurred."),
    }),
  );
}

export function InboxQuickActions(props: {
  mode: InboxQuickMode;
  threadRef: ScopedThreadRef;
  title: string;
  doneLabel?: string | undefined;
  onDone?: (() => void) | undefined;
  onRestore?: (() => void) | undefined;
  onOpen: () => void;
  pinned: boolean;
  snoozed: boolean;
}) {
  const text = useUiText();
  const { mode, threadRef } = props;
  const {
    archiveThread,
    confirmAndDeleteThread,
    markThreadUnread,
    snoozeThread,
    pinThread,
    confirmAndUnpinThread,
    unsnoozeThread,
  } = useThreadActions();
  const confirmArchive = useClientSettings((settings) => settings.confirmThreadArchive);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  // Read the time once per opening and keep the items until the close finishes: clearing them
  // on close would shrink the menu while it is still fading out.
  const [presetsAt, setPresetsAt] = useState<Date | null>(null);
  const presets = presetsAt
    ? resolveSnoozePresets(presetsAt, timestampFormat, threadRef.environmentId)
    : [];
  const changeMenuOpen = (open: boolean) => {
    if (open) setPresetsAt(new Date());
    setMenuOpen(open);
  };

  const stop = (event: ReactMouseEvent) => {
    event.stopPropagation();
    void (async () => {
      const result = await interruptTurn({
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId },
      });
      if (result._tag === "Failure") reportFailure(text("Failed to stop thread"), result);
    })();
  };
  const archive = () => {
    void (async () => {
      if (confirmArchive) {
        const api = readLocalApi();
        if (!api) return;
        const confirmed = await api.dialogs.confirm(
          text("Archive thread “{title}”?", { title: props.title }),
        );
        if (!confirmed) return;
      }
      const result = await archiveThread(threadRef);
      if (result._tag === "Failure") reportFailure(text("Failed to archive thread"), result);
    })();
  };
  const snooze = (presetId: string) => {
    const picked = pickSnoozePreset(presets, presetId, timestampFormat, threadRef.environmentId);
    if (!picked) return;
    void (async () => {
      const result = await snoozeThread(threadRef, picked.snoozedUntil);
      if (result._tag === "Failure") reportFailure(text("Failed to snooze thread"), result);
    })();
  };
  const remove = () => {
    void (async () => {
      const result = await confirmAndDeleteThread(threadRef);
      if (result._tag === "Failure") reportFailure(text("Failed to delete thread"), result);
    })();
  };

  const iconButton = (
    key: string,
    label: string,
    icon: ReactNode,
    onClick: (event: ReactMouseEvent) => void,
    tone?: "done" | "stop",
  ) => (
    <Tooltip key={key}>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            data-inbox-quick-action={key}
            onClick={(event) => {
              event.stopPropagation();
              onClick(event);
            }}
            className={cn(
              "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none transition-[color,background-color,scale] duration-(--motion-press) ease-standard hover:bg-foreground/8 hover:text-sidebar-foreground active:scale-94 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              tone === "done" && "hover:bg-success/12 hover:text-success-foreground",
              tone === "stop" &&
                "text-destructive-foreground/80 hover:bg-destructive/10 hover:text-destructive-foreground",
            )}
          />
        }
      >
        {icon}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );

  return (
    <span
      data-inbox-quick-actions={mode}
      data-menu-open={menuOpen || undefined}
      className={cn(
        // Sits where the row's time was; the title tail fades out beneath it (.workbench-row-fade).
        "pointer-events-none absolute top-1.5 right-1.5 flex h-5 items-center gap-px opacity-0 transition-opacity duration-(--motion-hover) ease-standard motion-reduce:transition-none",
        // Same trigger as the title fade and time (skins.css): hover, keyboard focus anywhere in
        // the row, or an open menu. Touch has no hover, so the strip stays reachable there,
        // except Stop, which must not sit under a thumb scrolling the list.
        "group-hover/inbox-row:pointer-events-auto group-hover/inbox-row:opacity-100 group-has-[:focus-visible]/inbox-row:pointer-events-auto group-has-[:focus-visible]/inbox-row:opacity-100",
        mode !== "running" && "pointer-coarse:pointer-events-auto pointer-coarse:opacity-100",
        menuOpen && "pointer-events-auto opacity-100",
      )}
    >
      {mode === "running" ? (
        iconButton(
          "stop",
          text("Stop"),
          <SquareIcon className="size-3 fill-current" />,
          stop,
          "stop",
        )
      ) : mode === "needs-you" ? (
        <button
          type="button"
          data-inbox-quick-action="open"
          onClick={(event) => {
            event.stopPropagation();
            props.onOpen();
          }}
          className="inline-flex h-5.5 shrink-0 cursor-pointer items-center rounded-md px-1.5 text-xs font-medium text-warning-foreground outline-none hover:bg-warning/12 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {text("Handle")}
        </button>
      ) : mode === "done" ? (
        props.onRestore ? (
          iconButton("restore", text("Restore"), <Undo2Icon className="size-3.5" />, () =>
            props.onRestore?.(),
          )
        ) : null
      ) : props.onDone ? (
        iconButton(
          "done",
          props.doneLabel ?? text("Mark done"),
          <CheckIcon className="size-3.5" />,
          () => props.onDone?.(),
          "done",
        )
      ) : null}
      {mode === "finished" || mode === "done"
        ? iconButton("archive", text("Archive"), <ArchiveIcon className="size-3.5" />, archive)
        : null}
      <Menu
        open={menuOpen}
        onOpenChange={changeMenuOpen}
        onOpenChangeComplete={(open) => {
          if (!open) setPresetsAt(null);
        }}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={text("More")}
                    data-inbox-quick-action="more"
                    onClick={(event) => event.stopPropagation()}
                    className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none transition-colors duration-(--motion-press) ease-standard hover:bg-foreground/8 hover:text-sidebar-foreground active:bg-foreground/12 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
              />
            }
          >
            <EllipsisIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup side="top">{text("More")}</TooltipPopup>
        </Tooltip>
        <MenuPopup side="bottom" align="end">
          <MenuItem
            onClick={() =>
              void (props.pinned ? confirmAndUnpinThread(threadRef) : pinThread(threadRef))
            }
          >
            {props.pinned ? text("Unpin thread") : text("Pin thread")}
          </MenuItem>
          {props.snoozed ? (
            <MenuItem onClick={() => void unsnoozeThread(threadRef)}>{text("Restore")}</MenuItem>
          ) : null}
          {presets.map((preset) => (
            <MenuItem key={preset.id} onClick={() => snooze(preset.id)}>
              <AlarmClockIcon />
              {text(preset.label)}
              <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
            </MenuItem>
          ))}
          {presets.length > 0 ? <MenuSeparator /> : null}
          <MenuItem onClick={() => markThreadUnread(threadRef)}>
            <MailIcon />
            {text("Mark unread")}
          </MenuItem>
          {mode !== "running" ? (
            <MenuItem onClick={archive}>
              <ArchiveIcon />
              {text("Archive")}
            </MenuItem>
          ) : null}
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={remove}>
            <Trash2Icon />
            {text("Delete…")}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </span>
  );
}

export type InboxStatus = "running" | "needs-you" | "result" | "failed" | "done";

const INBOX_GLYPH_STATUS: Record<InboxStatus, SidebarGlyphStatus> = {
  running: "running",
  "needs-you": "waiting",
  result: "unread",
  failed: "error",
  done: "done",
};

/**
 * V14: the row's status dot is a button. It lists the task states; the current one is checked.
 * "In progress" follows the agent and cannot be picked by hand, and a pending request has to be
 * answered before the task can be marked done.
 */
export function InboxStatusDot(props: {
  status: InboxStatus;
  threadRef: ScopedThreadRef;
  onMarkDone?: (() => void) | undefined;
  onMarkTodo?: (() => void) | undefined;
}) {
  const text = useUiText();
  const { snoozeThread } = useThreadActions();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [open, setOpen] = useState(false);
  // As in the More menu: one time per opening, kept until the fade-out finishes.
  const [presetsAt, setPresetsAt] = useState<Date | null>(null);
  const presets = presetsAt
    ? resolveSnoozePresets(presetsAt, timestampFormat, props.threadRef.environmentId)
    : [];
  const snooze = (presetId: string) => {
    const picked = pickSnoozePreset(
      presets,
      presetId,
      timestampFormat,
      props.threadRef.environmentId,
    );
    if (!picked) return;
    void (async () => {
      const result = await snoozeThread(props.threadRef, picked.snoozedUntil);
      if (result._tag === "Failure") reportFailure(text("Failed to snooze thread"), result);
    })();
  };
  const current = props.status;
  const isTodo = current === "needs-you" || current === "result" || current === "failed";
  const mark = (on: boolean, afterDetail = false) => (
    <span
      aria-hidden
      className={cn(
        "inline-flex",
        afterDetail ? "ms-2" : "ms-auto",
        on ? "opacity-100" : "opacity-0",
      )}
    >
      <CheckIcon className="size-3.5" />
    </span>
  );
  return (
    <Menu
      open={open}
      onOpenChange={(next) => {
        if (next) setPresetsAt(new Date());
        setOpen(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) setPresetsAt(null);
      }}
    >
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={text("Change task status")}
            data-inbox-status={current}
            onClick={(event) => event.stopPropagation()}
            className="group/status-dot absolute start-1.5 top-1.5 z-10 grid size-6 cursor-pointer place-items-center rounded-full outline-none transition-colors hover:bg-(--glimmer-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <span aria-hidden data-sidebar-status-slot className="grid w-3.5 place-items-center">
          <span className="inline-flex items-center justify-center transition-transform duration-(--motion-hover) ease-standard motion-reduce:transition-none group-hover/status-dot:scale-110 group-data-popup-open/status-dot:scale-110">
            {current === "needs-you" ? (
              <span className="size-2 rounded-full bg-(--glimmer-warn,var(--warning))" />
            ) : (
              <SidebarStatusGlyph status={INBOX_GLYPH_STATUS[current]} />
            )}
          </span>
        </span>
      </MenuTrigger>
      <MenuPopup side="bottom" align="start">
        <MenuItem disabled>
          <SidebarStatusGlyph status="running" />
          {text("In progress")}
          <MenuItemDetail>{text("Follows the agent")}</MenuItemDetail>
          {mark(current === "running", true)}
        </MenuItem>
        <MenuItem disabled={isTodo || !props.onMarkTodo} onClick={() => props.onMarkTodo?.()}>
          <SidebarStatusGlyph status="waiting" />
          {text("Needs me")}
          {mark(isTodo)}
        </MenuItem>
        <MenuItem
          disabled={current === "done" || current === "needs-you" || !props.onMarkDone}
          onClick={() => props.onMarkDone?.()}
        >
          <SidebarStatusGlyph status="done" />
          {text("Done")}
          {current === "needs-you" ? (
            <MenuItemDetail>{text("Answer the request first")}</MenuItemDetail>
          ) : null}
          {mark(current === "done", current === "needs-you")}
        </MenuItem>
        {presets.length > 0 ? <MenuSeparator /> : null}
        {presets.map((preset) => (
          <MenuItem key={preset.id} onClick={() => snooze(preset.id)}>
            <AlarmClockIcon />
            {text("Remind me: {when}", { when: text(preset.label) })}
            <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
