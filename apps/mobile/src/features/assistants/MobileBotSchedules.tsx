import { useEnvironmentQuery } from "../../state/query";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ScheduledTaskId, type ScheduledTaskUpsertSchedule } from "@t3tools/contracts";
import type { BotScheduleDraft } from "@t3tools/shared/custom/orca-bot-types";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { AppText } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAction, BotError, BotSection } from "./MobileBotSheetControls";

function fixedSchedule(expression: string): ScheduledTaskUpsertSchedule | null {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6](?:-[0-6])?)$/u.exec(expression);
  if (!match) return null;
  const minute = Number(match[1]);
  const hour = Number(match[2]);
  if (minute > 59 || hour > 23) return null;
  const timeOfDay = [hour, minute].map((value) => String(value).padStart(2, "0")).join(":");
  const day = match[3];
  if (!day || day === "*") return { type: "fixed_time", timeOfDay };
  const [first, last = first] = day.split("-").map(Number);
  if (first === undefined || last === undefined || last < first) return null;
  return {
    type: "fixed_time",
    timeOfDay,
    weekdays: Array.from({ length: last - first + 1 }, (_, index) => first + index),
  };
}

export function MobileBotSchedules(props: {
  root: EnvironmentThreadShell;
  drafts: readonly BotScheduleDraft[];
  onSettings: () => void;
}) {
  const gt = useGT();
  const { root } = props;
  const environmentId = root.environmentId;
  const tasks = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const permitted = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask);
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const associated = (tasks.data?.tasks ?? []).filter((task) => task.threadId === root.id);
  return (
    <>
      <BotError error={error} />
      <BotSection title={gt("Scheduled tasks")}>
        {associated.length === 0 ? <AppText>{gt("No scheduled tasks")}</AppText> : null}
        {associated.map((task) => (
          <BotAction
            key={task.id}
            label={task.title + " · " + (task.enabled ? gt("Enabled") : gt("Paused"))}
            onPress={props.onSettings}
          />
        ))}
      </BotSection>
      <BotSection title={gt("Scheduled drafts")}>
        {props.drafts.map((draft) => {
          const id = ScheduledTaskId.make(`bot-${root.id}-${draft.id}`);
          const task = associated.find((entry) => entry.id === id);
          const schedule = fixedSchedule(draft.rrule);
          return (
            <BotSection key={draft.id} title={draft.what}>
              <AppText className="text-foreground-muted">{draft.when}</AppText>
              <BotAction
                label={
                  task?.enabled
                    ? gt("Enabled")
                    : schedule
                      ? gt("Enable schedule")
                      : gt("Open scheduled tasks")
                }
                disabled={task?.enabled || busy || (schedule !== null && !permitted)}
                onPress={() => {
                  if (!schedule) {
                    props.onSettings();
                    return;
                  }
                  setBusy(true);
                  setError(null);
                  const run = task
                    ? setEnabled({ environmentId, input: { id, enabled: true } })
                    : upsert({
                        environmentId,
                        input: {
                          id,
                          schedule,
                          enabled: true,
                          title: draft.what,
                          prompt: draft.prompt,
                          projectId: root.projectId,
                          threadId: root.id,
                          threadMode: "continue",
                          modelSelection: root.modelSelection,
                          runtimeMode: root.runtimeMode,
                          interactionMode: root.interactionMode,
                          creationSource: "mobile",
                          workspaceStrategy: { type: "root" },
                        },
                      });
                  void run
                    .then((result) => {
                      if (result._tag === "Failure") setError(gt("Could not save task"));
                    })
                    .finally(() => setBusy(false));
                }}
              />
            </BotSection>
          );
        })}
      </BotSection>
      <BotAction label={gt("Open scheduled tasks")} onPress={props.onSettings} />
    </>
  );
}
