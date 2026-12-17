import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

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
    <View className="gap-3 rounded-[22px] bg-card p-4">
      <View className="flex-row items-start gap-2">
        <AppText className="flex-1 text-base font-t3-medium">
          {displayThreadTitle(props.thread.title, m)}
        </AppText>
        <AppText className="text-xs text-danger-foreground">{gt("Failed")}</AppText>
      </View>
      {props.project ? (
        <AppText className="text-sm text-foreground-secondary" numberOfLines={1}>
          {formatHomeProjectMachineLabel(props.project, props.machineLabel)}
        </AppText>
      ) : null}
      <AppText className="text-base">
        {gt("{count, plural, one {{count} subagent failed} other {{count} subagents failed}}", {
          count: props.failed,
        })}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("View failed subagents")}
        onPress={props.onOpen}
        className="min-h-[48px] items-center justify-center rounded-full bg-subtle px-3 py-2 active:opacity-70"
      >
        <AppText className="text-center text-base font-t3-medium">
          {gt("View", { $context: "open conversation to review a request" })}
        </AppText>
      </Pressable>
    </View>
  );
}
