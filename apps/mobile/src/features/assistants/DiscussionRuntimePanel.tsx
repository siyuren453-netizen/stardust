import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import type { CustomServerConnection } from "../../custom/customHttp";
import { type DiscussionRoom, postDiscussionAction } from "./room-store";

export function DiscussionRuntimePanel({
  room,
  connection,
  onError,
}: {
  room: DiscussionRoom;
  connection: CustomServerConnection | null;
  onError: (error: string) => void;
}) {
  const gt = useGT();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const state = room.runtime;
  if (!state) return null;
  const name = (id: string) =>
    room.members.find((m) => (m.participantId ?? m.assistantId) === id)?.name ?? id;
  return (
    <>
      {state.status === "interrupted" && (
        <Text className="text-foreground-muted">{gt("Interrupted")}</Text>
      )}
      {state.active.length > 0 && (
        <Text className="text-sm text-foreground">
          {gt("Working")} · {state.active.map((j) => name(j.memberId)).join(", ")}
        </Text>
      )}
      {state.queue.length > 0 && (
        <Text className="text-sm text-foreground-muted">
          {gt("Queued")} · {state.queue.map((j) => name(j.memberId)).join(" → ")}
        </Text>
      )}
      {state.peerRequests
        .filter((r) => r.status === "answered")
        .map((req) => (
          <Text key={req.id} selectable className="text-sm text-foreground">
            {name(req.from)} → {name(req.to)} · {req.question}
            {"\n"}
            {req.answer}
          </Text>
        ))}
      {state.peerRequests
        .filter((r) => r.status === "pending")
        .map((req) => (
          <View key={req.id} className="gap-2 rounded-lg border border-border p-3">
            <Text className="text-sm text-foreground">
              {name(req.from)} → {name(req.to)}
            </Text>
            <Text selectable className="text-foreground">
              {req.question}
            </Text>
            {connection && (
              <View className="flex-row items-center gap-2">
                <AppTextInput
                  accessibilityLabel={req.question}
                  value={drafts[req.id] ?? ""}
                  onChangeText={(value) => setDrafts({ ...drafts, [req.id]: value })}
                  className="min-w-0 flex-1 text-foreground"
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={!drafts[req.id]?.trim()}
                  onPress={() => {
                    void postDiscussionAction(
                      connection,
                      room.id,
                      "peer-requests/" + encodeURIComponent(req.id) + "/answer",
                      { answer: drafts[req.id]?.trim() },
                    ).catch((error) => onError(String(error)));
                  }}
                >
                  <Text className="p-2 text-primary-text">{gt("Send")}</Text>
                </Pressable>
              </View>
            )}
          </View>
        ))}
    </>
  );
}
