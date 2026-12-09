import { StackActions, useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { assistantAllowsDelegation } from "../../custom/assistantProfiles";
import type { CustomServerConnection } from "../../custom/customHttp";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { uuidv4 } from "../../lib/uuid";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { V3PageTopBar } from "../layout/workspace/WorkspaceDrawerContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  DiscussionComposerPill,
  DiscussionMembersHeaderButton,
  DiscussionMemberStrip,
  DiscussionStarterTemplatesBody,
  formatDiscussionProductLabel,
  resolveDiscussionMemberProvider,
  type DiscussionMemberChipModel,
} from "./DiscussionRoomV3Parts";
import { editDiscussionRooms, type DiscussionRoom } from "./room-store";

export function DiscussionStarterScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly syncConnection: CustomServerConnection | null;
  readonly onOpenCreate: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const { themeAppearance } = useAppearancePreferences();
  const tokens = getGlimmerDepthTokens(themeAppearance);
  const { environments } = useEnvironments();
  const projects = useProjects();
  const threads = useThreadShells();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const [prompt, setPrompt] = useState("");

  const hostLabel =
    environments.find((env) => env.environmentId === props.environmentId)?.label ??
    gt("This computer");
  const primaryProject = projects.find(
    (entry) => entry.environmentId === props.environmentId && !entry.isScratch,
  )?.title;
  const availableAssistants = threads.filter(
    (t) =>
      t.environmentId === props.environmentId &&
      assistantAllowsDelegation(t.assistantProfile) &&
      !t.archivedAt &&
      !t.deletedAt,
  );
  const memberChips: DiscussionMemberChipModel[] =
    availableAssistants.length > 0
      ? availableAssistants.slice(0, 3).map((thread) => {
          const provider = resolveDiscussionMemberProvider({
            provider: thread.modelSelection.instanceId,
            name: thread.title,
            model: thread.modelSelection.model,
          });
          const productName = formatDiscussionProductLabel({ provider, name: thread.title });
          return {
            key: String(thread.id),
            provider,
            productName,
            stateLabel: gt("Standby"),
            mentionText: `@${productName} `,
          };
        })
      : [
          {
            key: "claude",
            provider: "claudeAgent",
            productName: "Claude",
            stateLabel: gt("Standby"),
            mentionText: "@Claude ",
          },
          {
            key: "codex",
            provider: "codex",
            productName: "Codex",
            stateLabel: gt("Standby"),
            mentionText: "@Codex ",
          },
          {
            key: "gemini",
            provider: "antigravity",
            productName: "Gemini",
            stateLabel: gt("Standby"),
            mentionText: "@Gemini ",
          },
        ];

  const subtitle = [
    ...(primaryProject ? [primaryProject] : []),
    hostLabel,
    gt("Read-only"),
    gt("0/2 rounds"),
  ].join(" · ");

  const handleStarterSend = () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    if (!canOperate || availableAssistants.length === 0) {
      props.onOpenCreate();
      return;
    }
    const room: DiscussionRoom = {
      id: uuidv4(),
      title: gt("Multi-model review group"),
      rounds: [],
      members: availableAssistants.slice(0, 3).map((t) => ({
        assistantId: t.id,
        threadId: ThreadId.make(uuidv4()),
        name: t.title,
      })),
    };
    editDiscussionRooms(props.environmentId, (previous) => [room, ...previous], {
      connection: props.syncConnection,
    });
    navigation.dispatch(
      StackActions.replace("DiscussionRoom", {
        environmentId: String(props.environmentId),
        roomId: room.id,
      }),
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: tokens.bgCanvas }}>
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <V3PageTopBar
        title={gt("Multi-model review group")}
        subtitle={subtitle}
        trailing={
          <DiscussionMembersHeaderButton
            accessibilityLabel={gt("Discussion settings and members")}
            onPress={props.onOpenCreate}
          />
        }
      />
      <DiscussionMemberStrip
        members={memberChips}
        onMention={(mention) => setPrompt((current) => `${mention}${current}`)}
      />
      <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
        <ScreenScrollView
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{ flexGrow: 1 }}
        >
          <DiscussionStarterTemplatesBody
            memberProviders={memberChips.map((chip) => chip.provider)}
            onSelectTemplate={(tpl) => setPrompt(tpl)}
          />
        </ScreenScrollView>
        <DiscussionComposerPill
          value={prompt}
          onChangeText={setPrompt}
          onSend={handleStarterSend}
          onPlusPress={props.onOpenCreate}
          canSend={prompt.trim().length > 0}
          canStop={false}
          bottomMargin={keyboardVisible ? 8 : Math.max(10, insets.bottom)}
        />
      </KeyboardAvoidingView>
    </View>
  );
}
