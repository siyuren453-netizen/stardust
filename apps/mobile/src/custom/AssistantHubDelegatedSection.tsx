import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { GLIMMER_TABULAR_NUM_STYLE, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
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
  const { tokens } = props;

  if (props.tasks.length === 0) {
    return (
      <View
        style={{
          borderRadius: 16,
          borderCurve: "continuous",
          backgroundColor: tokens.groupCardBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.hairline,
          paddingVertical: 28,
          paddingHorizontal: 16,
          alignItems: "center",
        }}
      >
        <AppText className="text-center text-sm" style={{ color: tokens.t3 }}>
          {gt("No delegated tasks yet")}
        </AppText>
      </View>
    );
  }

  return (
    <View className="gap-2">
      {props.showTitle === false ? null : (
        <AppText
          className="px-3 text-xs font-t3-semibold"
          style={[
            GLIMMER_TABULAR_NUM_STYLE,
            { color: tokens.sectionTitleColor, letterSpacing: 0.25 },
          ]}
        >
          {gt("Delegated tasks · {count}", { count: props.tasks.length })}
        </AppText>
      )}
      <View
        style={{
          borderRadius: 16,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor: tokens.groupCardBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.hairline,
        }}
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
          const dotColor =
            task.status === "error"
              ? tokens.bad
              : isApproval
                ? tokens.warn
                : task.status === "running"
                  ? tokens.ok
                  : tokens.t3;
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
                minHeight: 62,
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
                    start: 56,
                    end: 0,
                    height: StyleSheet.hairlineWidth,
                    backgroundColor: tokens.insetDividerColor,
                  }}
                />
              ) : null}
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 9,
                  borderCurve: "continuous",
                  backgroundColor: tokens.surfaceSubtle,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: tokens.hairline,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <ProviderIcon provider={task.thread.modelSelection?.provider} size={18} />
              </View>
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row items-center gap-2">
                  <AppText
                    numberOfLines={2}
                    className="min-w-0 flex-1 font-t3-semibold text-[15px]"
                    style={{ color: tokens.t1, letterSpacing: -0.15 }}
                  >
                    {displayThreadTitle(task.thread.title, m)}
                  </AppText>
                  <View className="max-w-[46%] flex-row items-center gap-1.5">
                    <View
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: dotColor,
                      }}
                    />
                    <AppText
                      className="shrink font-t3-medium text-xs"
                      style={{
                        color:
                          task.status === "error"
                            ? tokens.bad
                            : isApproval
                              ? tokens.warn
                              : tokens.t2,
                      }}
                    >
                      {stateLabel}
                    </AppText>
                  </View>
                </View>
                {previewLine ? (
                  <AppText numberOfLines={3} className="text-[13px]" style={{ color: tokens.t2 }}>
                    {previewLine}
                  </AppText>
                ) : null}
              </View>
              <SymbolView name="chevron.right" size={12} tintColor={tokens.t3} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
