import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { formatHomeProjectMachineLabel } from "./glimmerHomeHero";

export function HomeSubagentFailureCard(props: {
  readonly thread: EnvironmentThreadShell;
  readonly failed: number;
  readonly project?: string;
  readonly machineLabel?: string;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt("View failed subagents")}
      onPress={props.onOpen}
      className="gap-1 rounded-[16px] bg-card p-4 active:opacity-70"
    >
      <AppText className="text-base font-t3-medium">
        {displayThreadTitle(props.thread.title, m)}
      </AppText>
      {props.project ? (
        <AppText className="text-sm text-foreground-secondary" numberOfLines={1}>
          {formatHomeProjectMachineLabel(props.project, props.machineLabel)}
        </AppText>
      ) : null}
      <AppText className="text-sm text-danger-foreground">
        {gt("{count, plural, one {{count} subagent failed} other {{count} subagents failed}}", {
          count: props.failed,
        })}
      </AppText>
    </Pressable>
  );
}
