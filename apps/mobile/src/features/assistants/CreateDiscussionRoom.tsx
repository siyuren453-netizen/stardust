import { StackActions, useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { mascotAvatar, pickBotMascotForSeed } from "@t3tools/shared/custom/orca-bot-mascots";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";
import { assistantAllowsDelegation } from "../../custom/assistantProfiles";
import type { CustomServerConnection } from "../../custom/customHttp";
import { useMobileBotClient, useMobileBotDirectory } from "../../custom/use-mobile-bots";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useThreadShells } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { SettingsSection } from "../settings/components/SettingsSection";
import { editDiscussionRooms } from "./room-store";

export function CreateDiscussionRoom({
  environmentId,
  syncConnection,
}: {
  environmentId: EnvironmentId;
  syncConnection: CustomServerConnection | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const threads = useThreadShells();
  const assistants = threads.filter(
    (t) =>
      t.environmentId === environmentId &&
      assistantAllowsDelegation(t.assistantProfile) &&
      !t.archivedAt &&
      !t.deletedAt,
  );
  const [title, setTitle] = useState("");
  const [members, setMembers] = useState<readonly ThreadId[]>([]);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const botClient = useMobileBotClient(environmentId);
  const bots = useMobileBotDirectory(botClient, true);
  return (
    <SettingsScreen title={gt("New group chat")}>
      <ScreenScrollView
        contentContainerClassName="gap-4 px-4 py-4"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
      >
        <SettingsSection title={gt("Name")}>
          <AppTextInput
            accessibilityLabel={gt("Group name")}
            placeholder={gt("Group name")}
            value={title}
            onChangeText={setTitle}
            maxLength={100}
            className="px-4 py-3 text-foreground"
          />
        </SettingsSection>
        <SettingsSection title={gt("Members")}>
          {assistants.length === 0 ? (
            <Text className="px-4 py-3 text-foreground-muted">{gt("Add an assistant first")}</Text>
          ) : (
            assistants.map((t, index) => (
              <Pressable
                key={t.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: members.includes(t.id) }}
                onPress={() =>
                  setMembers(
                    members.includes(t.id)
                      ? members.filter((id) => id !== t.id)
                      : [...members, t.id],
                  )
                }
                className={cn(
                  "min-h-12 flex-row items-center px-4 py-3 active:opacity-75",
                  index < assistants.length - 1 && "border-b border-border",
                )}
              >
                <AssistantAvatarSvg
                  size={28}
                  bot={bots.find((bot) => bot.threadId === t.id)}
                  botClient={botClient}
                  avatar={
                    bots.some((bot) => bot.threadId === t.id)
                      ? undefined
                      : mascotAvatar(pickBotMascotForSeed(t.id))
                  }
                />
                <Text className="ml-2 flex-1 text-foreground">{t.title}</Text>
                <Text className="text-primary-text">{members.includes(t.id) ? "✓" : "○"}</Text>
              </Pressable>
            ))
          )}
        </SettingsSection>
        <Pressable
          accessibilityRole="button"
          disabled={!permitted || !title.trim() || !members.length}
          className="items-center rounded-2xl bg-primary p-3 disabled:opacity-50"
          onPress={() => {
            const room = {
              id: uuidv4(),
              title: title.trim(),
              rounds: [],
              members: assistants
                .filter((t) => members.includes(t.id))
                .map((t) => ({
                  assistantId: t.id,
                  threadId: ThreadId.make(uuidv4()),
                  name: t.title,
                })),
            };
            editDiscussionRooms(environmentId, (previous) => [room, ...previous], {
              connection: syncConnection,
            });
            navigation.dispatch(
              StackActions.replace("DiscussionRoom", { environmentId, roomId: room.id }),
            );
          }}
        >
          <Text className="font-t3-semibold text-primary-foreground">
            {gt("Create group chat")}
          </Text>
        </Pressable>
      </ScreenScrollView>
    </SettingsScreen>
  );
}
