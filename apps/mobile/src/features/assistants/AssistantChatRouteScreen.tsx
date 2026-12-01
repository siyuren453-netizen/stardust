import { EnvironmentId, ThreadId, type AssistantPreset } from "@t3tools/contracts";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { Keyboard, type ViewStyle } from "react-native";

import { useBarOverlap } from "../../components/ui/useBarInset";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useThreadShell } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { startOpeningEnvironmentThread } from "../../state/threads";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  MobileAssistantConversationView,
  type ActiveMobileAssistantChat,
} from "./AssistantHubWorkspaceView";

export type AssistantChatRouteParams = {
  readonly environmentId: string;
  readonly assistantThreadId: string;
  readonly conversationThreadId: string;
  readonly name?: string;
  readonly role?: string;
  readonly preset?: AssistantPreset;
  readonly isButler?: boolean;
};

export function AssistantChatRouteScreen({ route }: StaticScreenProps<AssistantChatRouteParams>) {
  const navigation = useNavigation();
  const barOverlap = useBarOverlap();
  const { themeId, themeAppearance } = useAppearancePreferences();
  const { environments } = useEnvironments();

  const environmentId = EnvironmentId.make(route.params.environmentId);
  const assistantThreadId = route.params.assistantThreadId;
  const conversationThreadId = route.params.conversationThreadId;

  const assistantShell = useThreadShell({
    environmentId,
    threadId: ThreadId.make(assistantThreadId),
  });
  const activeEnvironment =
    environments.find((entry) => entry.environmentId === environmentId) ?? null;

  const profile = assistantShell?.assistantProfile;
  const isButler =
    profile !== undefined ? profile.kind === "butler" : route.params.isButler === true;
  const preset: AssistantPreset | undefined =
    profile !== undefined
      ? profile.kind === "butler"
        ? "butler"
        : profile.preset
      : route.params.preset;
  const chat: ActiveMobileAssistantChat = {
    environmentId,
    assistantThreadId,
    conversationThreadId,
    name: assistantShell?.title ?? route.params.name ?? "助手",
    role: profile?.role ?? route.params.role ?? "",
    preset,
    isButler,
  };

  const isRainyWindow = themeId === "rainy-window";
  const depthTokens = getGlimmerDepthTokens(themeAppearance);
  const chatSurfaceStyle: ViewStyle | undefined = isRainyWindow
    ? {
        backgroundColor: depthTokens.raise,
        borderColor: depthTokens.line,
      }
    : undefined;

  const goBack = () => {
    Keyboard.dismiss();
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.getParent()?.goBack();
    }
  };

  const openFullThread = () => {
    Keyboard.dismiss();
    startOpeningEnvironmentThread(environmentId, ThreadId.make(conversationThreadId));
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(environmentId),
        threadId: conversationThreadId,
      }),
    );
  };

  return (
    <MobileAssistantConversationView
      key={`${environmentId}:${conversationThreadId}`}
      mode="route"
      chat={chat}
      connectionPhase={activeEnvironment?.connection.phase ?? null}
      isRainyWindow={isRainyWindow}
      themeAppearance={themeAppearance}
      cardStyle={chatSurfaceStyle}
      inputStyle={chatSurfaceStyle}
      bottomClearance={0}
      topOverlap={barOverlap}
      onBack={goBack}
      onOpenFullThread={openFullThread}
    />
  );
}
