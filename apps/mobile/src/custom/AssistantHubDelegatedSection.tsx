import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { ListSection } from "../components/ui/ListSection";
import { AppText } from "../components/ui/AppText";
import { NeutralStatusMark } from "../components/ui/NeutralStatusMark";
import type { GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import type { DelegatedAssistantTaskItem, MobileAssistantThread } from "./assistantProfiles";

export function formatDelegatedTaskPreview(input: {
  readonly statusLabel: string;
  readonly projectTitle?: string | null | undefined;
  readonly environmentLabel?: string | null | undefined;
  readonly replyText?: string | null | undefined;
}): string {
  const origin = [input.statusLabel.trim(), input.projectTitle?.trim()].filter(Boolean).join(" · ");
  return [origin, input.environmentLabel?.trim(), input.replyText?.trim()]
    .filter(Boolean)
    .join("\n");
}

export interface OpenDelegatedTaskPayload<T extends MobileAssistantThread = MobileAssistantThread> {
  readonly threadId: string;
  readonly environmentId: EnvironmentId;
  readonly thread: T;
  readonly assistant: T;
}

export function AssistantHubDelegatedSection<
  T extends MobileAssistantThread = MobileAssistantThread,
>(props: {
  readonly tasks: readonly DelegatedAssistantTaskItem<T>[];
  readonly showTitle?: boolean;
  readonly appearance: MobileThemeAppearance;
  readonly tokens: GlimmerDepthTokens;
  readonly projectTitleByKey?: ReadonlyMap<string, string> | undefined;
  readonly environmentLabelById?: ReadonlyMap<EnvironmentId, string> | undefined;
  readonly onOpenDelegatedTask?: ((payload: OpenDelegatedTaskPayload<T>) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { tokens, appearance } = props;

  if (props.tasks.length === 0) {
    return (
      <AppText className="py-5 text-center text-sm text-foreground-muted">
        {gt("No delegated tasks yet")}
      </AppText>
    );
  }

  return (
    <ListSection
      title={
        props.showTitle === false
          ? undefined
          : gt("Delegated tasks · {count}", { count: props.tasks.length })
      }
    >
      {props.tasks.map((task, index) => {
        const taskProjectId =
          "projectId" in task.thread && typeof task.thread.projectId === "string"
            ? task.thread.projectId
            : null;
        const projectTitle = taskProjectId
          ? props.projectTitleByKey?.get(`${task.thread.environmentId}:${taskProjectId}`)
          : undefined;
        const environmentLabel =
          props.environmentLabelById && props.environmentLabelById.size > 1
            ? props.environmentLabelById.get(task.thread.environmentId)
            : undefined;
        const isApproval = task.status === "waiting" || task.status === "error";
        const stateKind = isApproval ? "approval" : task.status === "running" ? "running" : "done";
        const stateLabel =
          task.status === "error"
            ? gt("Failed")
            : isApproval
              ? gt("Awaiting approval")
              : task.status === "running"
                ? gt("In progress")
                : gt("Completed");
        const previewLine = formatDelegatedTaskPreview({
          statusLabel: task.assistant.title,
          projectTitle,
          environmentLabel,
          replyText: task.thread.assistantReply?.text,
        });
        return (
          <Pressable
            key={task.key}
            accessibilityRole="button"
            accessibilityLabel={displayThreadTitle(task.thread.title, m)}
            onPress={() =>
              props.onOpenDelegatedTask?.({
                threadId: task.thread.id,
                environmentId: task.thread.environmentId,
                thread: task.thread,
                assistant: task.assistant,
              })
            }
            style={({ pressed }) => ({
              minHeight: 64,
              paddingHorizontal: 16,
              paddingVertical: 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              opacity: pressed ? 0.68 : 1,
            })}
          >
            {index > 0 ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 0,
                  start: 52,
                  end: 0,
                  height: 0.5,
                  backgroundColor: tokens.line,
                }}
              />
            ) : null}
            <ProviderIcon provider={task.thread.modelSelection?.provider} size={24} />
            <View className="min-w-0 flex-1 gap-1">
              <View className="flex-row items-center gap-2">
                <AppText
                  numberOfLines={2}
                  className="min-w-0 flex-1 font-t3-medium text-base text-foreground"
                >
                  {displayThreadTitle(task.thread.title, m)}
                </AppText>
                <View className="max-w-[48%] flex-row items-center gap-1">
                  <NeutralStatusMark
                    kind={stateKind}
                    appearance={appearance}
                    size={isApproval ? 13 : 12}
                  />
                  <AppText
                    className="shrink text-xs"
                    style={{
                      color:
                        task.status === "error" ? tokens.bad : isApproval ? tokens.warn : tokens.t2,
                    }}
                  >
                    {stateLabel}
                  </AppText>
                </View>
              </View>
              {previewLine ? (
                <AppText numberOfLines={3} className="text-sm text-foreground-secondary">
                  {previewLine}
                </AppText>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </ListSection>
  );
}
