import { useRef, useState } from "react";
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

  return (
    <div className="grid gap-3">
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canOperate || !canSchedule}
          onClick={() => setEditor({})}
        >
          {t("New scheduled task")}
        </Button>
      </div>
      {tasks.length === 0 && bot.schedules.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("No scheduled tasks")}</p>
      )}
      {tasks.map(({ task }) => (
        <Link
          key={task.id}
          to="/schedule"
          search={{ environmentId, taskId: task.id }}
          className="flex items-center justify-between gap-2 rounded-md border border-border p-2 text-sm hover:bg-muted"
        >
          <span>{task.title}</span>
          <span className="text-xs text-muted-foreground">
            {t(task.enabled ? "Enabled" : "Paused")}
          </span>
        </Link>
      ))}
      {bot.schedules
        .filter((draft) => {
          const schedules = fixedTimesForBotDraft(draft.rrule);
          return (
            schedules.length === 0 ||
            schedules.some(
              (_, index) =>
                !tasks.some(({ task }) => task.id === botDraftScheduleId(bot.id, draft.id, index)),
            )
          );
        })
        .map((draft) => (
          <section
            key={draft.id}
            className="grid gap-1 rounded-md border border-border p-2 text-sm"
          >
            <h3 className="font-medium">{draft.what}</h3>
            <p className="text-xs text-muted-foreground">
              {draft.when} · {t("Paused")}
            </p>
            <div>
              {fixedTimesForBotDraft(draft.rrule).length > 0 ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!canOperate || !canSchedule || saving}
                  onClick={() => void enable(draft)}
                >
                  {t("Enable schedule")}
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t(
                    "This recurrence is unavailable. Choose a supported schedule to use this draft.",
                  )}
                </p>
              )}
            </div>
            {fixedTimesForBotDraft(draft.rrule).length === 0 && (
              <div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!canOperate || !canSchedule}
                  onClick={() => setEditor({ draft })}
                >
                  {t("New scheduled task")}
                </Button>
              </div>
            )}
          </section>
        ))}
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
