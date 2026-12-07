import {
  resolveSnoozePresets as defaultPresets,
  pickSnoozePreset as pickDefaultPreset,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";
import { uiText } from "../i18n";
import { mutateTaskBoard, useTaskBoard } from "../taskBoard";
import { boardStateLabel, matchBoardTask, type BoardTask } from "../taskBoard.logic";
import { requestCustomSnooze } from "./CustomSnoozeDialog";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "./Sidebar.snooze";
import { Button } from "./ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";
import { toastManager } from "./ui/toast";

export function TaskBoardSnooze({
  task,
  environmentId,
}: {
  task: BoardTask;
  environmentId?: EnvironmentId | undefined;
}) {
  const [presets, setPresets] = useState<ReadonlyArray<SnoozePreset>>([]);
  const save = async (until: string) => {
    try {
      await mutateTaskBoard("snooze", { folder: task.folder, until });
    } catch (error) {
      toastManager.add({ type: "error", title: String(error) });
    }
  };
  return (
    <Menu
      onOpenChange={(open) => {
        if (open)
          setPresets(
            environmentId
              ? resolveSnoozePresets(new Date(), "locale", environmentId)
              : defaultPresets(new Date()),
          );
      }}
    >
      <MenuTrigger render={<Button size="xs" variant="outline" />}>
        {uiText("Remind me later")}
      </MenuTrigger>
      <MenuPopup>
        {presets.map((preset) => (
          <MenuItem
            key={preset.id}
            onClick={() => {
              const picked = environmentId
                ? pickSnoozePreset(presets, preset.id, "locale", environmentId)
                : pickDefaultPreset({ shown: presets, id: preset.id, now: new Date() });
              if (picked) void save(picked.snoozedUntil);
            }}
          >
            {preset.label} · {preset.whenLabel}
          </MenuItem>
        ))}
        <MenuItem
          onClick={async () => {
            const choice = await requestCustomSnooze();
            if (choice) await save(choice.snoozedUntil);
          }}
        >
          {uiText("Custom…")}
        </MenuItem>
        {task.snoozed ? (
          <MenuItem onClick={() => void save("")}>{uiText("Cancel reminder")}</MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

export function TaskBoardBadge() {
  // Same rule as the sidebar entry and the inbox: requests that need the user, not snoozed.
  const count = useTaskBoard((s) =>
    s.error
      ? 0
      : (s.data?.tasks.filter(
          (task) => !task.snoozed && (task.state === "user" || task.state === "blocked"),
        ).length ?? 0),
  );
  return count ? (
    <span className="rounded-full bg-warning/15 px-1.5 text-3xs tabular-nums text-warning-foreground">
      {count}
    </span>
  ) : null;
}

export function TaskBoardDot({ cwd, threadId }: { cwd: string | null; threadId: string }) {
  const state = useTaskBoard((s) =>
    s.error ? null : matchBoardTask(s.data?.tasks ?? [], cwd, threadId)?.state,
  );
  if (!state || state === "done") return null;
  return (
    <span
      aria-label={uiText("Project tasks: {count}", { count: boardStateLabel[state] })}
      className={`size-1.5 shrink-0 rounded-full ${state === "user" ? "bg-warning" : state === "blocked" ? "bg-destructive" : "bg-primary"}`}
    />
  );
}
