import { LegendList } from "@legendapp/list/react-native";
import type { RunId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { Sheet } from "../../../components/ui/Sheet";
import { AppText } from "../../../components/ui/AppText";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import type { ThreadFeedActivity } from "../../../lib/threadActivity";
import { isReplyStep } from "./replyDetails";

export function ReplyStepsSheet(props: {
  readonly steps: readonly ThreadFeedActivity[];
  readonly runId: RunId | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const activeSteps = props.runId
    ? props.steps.filter((item) => item.runId === props.runId && isReplyStep(item))
    : props.steps;
  return (
    <Sheet title={gt("{count} steps", { count: activeSteps.length })} onClose={props.onClose}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        estimatedItemSize={46}
        data={activeSteps}
        keyExtractor={(item) => item.id}
        contentContainerClassName="px-4 pb-8"
        renderItem={({ item, index }) => (
          <View className="flex-row gap-3 border-b border-border px-1 py-3">
            <AppText className="text-sm tabular-nums text-foreground-secondary">
              {index + 1}
            </AppText>
            <AppText selectable className="flex-1 text-sm text-foreground">
              {item.summary}
            </AppText>
          </View>
        )}
      />
    </Sheet>
  );
}
