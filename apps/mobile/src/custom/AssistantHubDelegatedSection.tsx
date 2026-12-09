import { displayThreadTitle } from "@t3tools/client-runtime/operations";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../components/ProviderIcon";
import { SymbolView } from "../components/ui/AppSymbol";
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
  return [
    input.statusLabel.trim(),
    input.projectTitle?.trim() || "",
    input.environmentLabel?.trim() || "",
    input.replyText?.trim() || "",
  ]
    .filter(Boolean)
    .join(" · ");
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
  readonly appearance: MobileThemeAppearance;
  readonly tokens: GlimmerDepthTokens;
  readonly projectTitleByKey?: ReadonlyMap<string, string> | undefined;
  readonly environmentLabelById?: ReadonlyMap<EnvironmentId, string> | undefined;
  readonly onOpenDelegatedTask?: ((payload: OpenDelegatedTaskPayload<T>) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { tokens, appearance } = props;

  return (
    <View style={{ gap: 7 }}>
      <AppText
        style={{
          paddingHorizontal: 2,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "500",
          color: tokens.t3,
        }}
      >
        {gt("Delegated tasks · {count}", { count: props.tasks.length })}
      </AppText>
      {props.tasks.length > 0 ? (
        <View
          style={{
            backgroundColor: tokens.sheet,
            borderRadius: 20,
            paddingHorizontal: 14,
            paddingVertical: 2,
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
            const stateKind = isApproval
              ? "approval"
              : task.status === "running"
                ? "running"
                : "done";
            const stateLabel = isApproval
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
                  minHeight: 60,
                  paddingVertical: 9,
                  gap: 3,
                  borderTopWidth: index > 0 ? 1 : 0,
                  borderTopColor: tokens.line,
                  opacity: pressed ? 0.74 : 1,
                })}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <ProviderIcon provider={task.thread.modelSelection?.provider} size={16} />
                    <AppText
                      numberOfLines={1}
                      style={{
                        fontSize: 15,
                        lineHeight: 20,
                        fontWeight: "500",
                        color: tokens.t1,
                        flexShrink: 1,
                      }}
                    >
                      {displayThreadTitle(task.thread.title, m)}
                    </AppText>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <NeutralStatusMark
                      kind={stateKind}
                      appearance={appearance}
                      size={isApproval ? 13 : 12}
                    />
                    <AppText
                      style={{
                        fontSize: 12.5,
                        lineHeight: 16,
                        fontWeight: "500",
                        color: isApproval ? tokens.t1 : tokens.t2,
                      }}
                    >
                      {stateLabel}
                    </AppText>
                    <SymbolView name="chevron.right" size={12} tintColor={tokens.t3} />
                  </View>
                </View>
                {previewLine ? (
                  <AppText
                    numberOfLines={1}
                    style={{ fontSize: 13.5, lineHeight: 19, color: tokens.t2 }}
                  >
                    {previewLine}
                  </AppText>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : (
        <AppText style={{ paddingVertical: 18, fontSize: 13.5, color: tokens.t3 }}>
          {gt("No delegated tasks yet")}
        </AppText>
      )}
    </View>
  );
}
