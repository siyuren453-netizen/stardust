import { useRef, useState } from "react";
import { CalendarClockIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useAtomCommand } from "../state/use-atom-command";
import type { BotHomeSnapshot, BotScheduleDraft } from "@t3tools/shared/custom/orca-bot-types";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import {
  ScheduledTaskEditorDialog,
  useScheduledTaskSummary,
} from "../components/settings/ScheduledTasksSettings";
import { SettingsScopeProvider } from "../components/settings/SettingsScopeContext";
import { cn } from "../lib/utils";
import { serverEnvironment } from "../state/server";
import { botDraftScheduleId, fixedTimesForBotDraft } from "./botScheduleDraft";
import { useAssistantText } from "./i18n/assistantText";

export function BotAutomations({
  bot,
  assistant,
  history,
  canOperate,
}: {
  bot: BotHomeSnapshot;
  assistant: EnvironmentThreadShell;
  history: readonly EnvironmentThreadShell[];
  canOperate: boolean;
}) {
  const t = useAssistantText();
  const { environmentId } = assistant;
  const tasks = useScheduledTaskSummary([environmentId]).filter(({ task }) =>
    history.some(({ id }) => id === task.threadId),
  );
  const [editor, setEditor] = useState<{ draft?: BotScheduleDraft }>();
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const canSchedule = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, { reportFailure: false });

  const enable = async (draft: BotScheduleDraft) => {
    if (!canOperate || !canSchedule || pending.current) return;
    pending.current = true;
    setSaving(true);
    const schedules = fixedTimesForBotDraft(draft.rrule);
    let failed = false;
    for (const [index, schedule] of schedules.entries()) {
      const id = botDraftScheduleId(bot.id, draft.id, index);
      if (tasks.some(({ task }) => task.id === id)) continue;
      const result = await upsert({
        environmentId,
        input: {
          id,
          title: draft.what,
          prompt: draft.prompt,
          enabled: true,
          schedule,
          projectId: assistant.projectId,
          threadId: assistant.id,
          workspaceStrategy: { type: "root" },
          modelSelection: assistant.modelSelection,
          runtimeMode: assistant.runtimeMode,
          interactionMode: assistant.interactionMode,
          creationSource: "web",
        },
      });
      if (result._tag === "Failure") {
        failed = true;
        break;
      }
    }
    pending.current = false;
    setSaving(false);
    if (failed) toastManager.add({ type: "error", title: t("Could not enable schedule") });
  };

  const pendingDrafts = bot.schedules.filter((draft) => {
    const schedules = fixedTimesForBotDraft(draft.rrule);
    return (
      schedules.length === 0 ||
      schedules.some(
        (_, index) =>
          !tasks.some(({ task }) => task.id === botDraftScheduleId(bot.id, draft.id, index)),
      )
    );
  });

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-muted-foreground">{t("Automations")}</span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!canOperate || !canSchedule}
          onClick={() => setEditor({})}
        >
          <PlusIcon />
          {t("New scheduled task")}
        </Button>
      </div>

      {tasks.length === 0 && pendingDrafts.length === 0 && (
        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-8 text-center">
          <CalendarClockIcon className="size-5 text-muted-foreground/65" aria-hidden />
          <p className="text-xs text-muted-foreground">{t("No scheduled tasks")}</p>
        </div>
      )}

      {tasks.map(({ task }) => (
        <Link
          key={task.id}
          to="/schedule"
          search={{ environmentId, taskId: task.id }}
          className="flex items-center justify-between gap-2.5 rounded-xl border border-border/60 bg-background/60 px-3 py-2.5 text-sm transition-colors hover:border-border hover:bg-(--glimmer-hover)"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className={cn(
                "h-3 w-[2.5px] shrink-0 rounded-full",
                task.enabled ? "bg-success" : "bg-muted-foreground/40",
              )}
            />
            <span className="truncate text-xs font-medium text-foreground">{task.title}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
            <span>{t(task.enabled ? "Enabled" : "Paused")}</span>
            <ChevronRightIcon className="size-3.5 opacity-60" aria-hidden />
          </span>
        </Link>
      ))}

      {pendingDrafts.map((draft) => {
        const supportedTimes = fixedTimesForBotDraft(draft.rrule);
        return (
          <section
            key={draft.id}
            className="grid gap-2 rounded-xl border border-border/60 bg-muted/20 p-3 text-sm"
          >
            <div className="space-y-0.5">
              <h3 className="text-xs font-semibold text-foreground">{draft.what}</h3>
              <p className="text-2xs text-muted-foreground">
                {draft.when} · {t("Paused")}
              </p>
            </div>
            {supportedTimes.length > 0 ? (
              <div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!canOperate || !canSchedule || saving}
                  onClick={() => void enable(draft)}
                >
                  {t("Enable schedule")}
                </Button>
              </div>
            ) : (
              <div className="grid gap-2">
                <p className="text-2xs leading-relaxed text-muted-foreground">
                  {t(
                    "This recurrence is unavailable. Choose a supported schedule to use this draft.",
                  )}
                </p>
                <div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={!canOperate || !canSchedule}
                    onClick={() => setEditor({ draft })}
                  >
                    {t("Set up schedule")}
                  </Button>
                </div>
              </div>
            )}
          </section>
        );
      })}

      {editor && (
        <SettingsScopeProvider search={{}} onChange={() => undefined}>
          <ScheduledTaskEditorDialog
            initialEnvironmentId={environmentId}
            initialThread={assistant}
            task={null}
            {...(editor.draft
              ? { initialContent: { title: editor.draft.what, prompt: editor.draft.prompt } }
              : {})}
            onClose={() => setEditor(undefined)}
          />
        </SettingsScopeProvider>
      )}
    </div>
  );
}
