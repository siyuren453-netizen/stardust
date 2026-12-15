import { ConversationTitleButton } from "../../components/ConversationTitleButton";
import { Platform } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

export interface ThreadHeaderProps {
  readonly title: string;
  readonly subtitle: string;
  readonly host?: string | null | undefined;
  readonly connected?: boolean | undefined;
  readonly status?: string | null | undefined;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: { readonly transfer: AppBarAction };
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
}

export function ThreadHeader(
  props: ThreadHeaderProps & {
    readonly conversationTools?: ReadonlyArray<AppBarMenuItem>;
    readonly onOpenQuota?: () => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { layout, toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);

  // Android draws compact thread navigation in the feed overlay.
  if (
    Platform.OS === "android" &&
    !layout.usesSplitView &&
    !props.draft &&
    !props.onReturnToThread
  ) {
    return <NativeStackScreenOptions options={{ headerShown: false }} />;
  }
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] = props.hasThreadCwd
    ? [
        {
          accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
          icon: "folder",
          selected: filesVisible,
          disabled: !props.gitControls.canOpenFiles,
          separateBackground: false,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        },
      ]
    : [];
  const menus = [gitMenu, terminalMenu].filter((menu): menu is AppBarMenu => menu !== null);
  const localizedSubtitle = props.subtitle
    ? props.subtitle
        .split(" · ")
        .map((segment) => (segment === "No project" ? gt("No project") : segment))
        .join(" · ")
    : props.subtitle;

  const useCompactToolsMenu = Platform.OS === "ios" && !layout.usesSplitView;
  const conversationTools = props.conversationTools ?? [];
  const toolItems = [
    ...conversationTools,
    ...(props.onOpenQuota
      ? [
          {
            id: "subscription-quota",
            title: gt("Subscription quota"),
            icon: "gauge",
            onPress: props.onOpenQuota,
          },
        ]
      : []),
    ...(useCompactToolsMenu
      ? menus.map((menu) => ({
          id: menu.title,
          title: menu.title,
          icon: typeof menu.icon === "string" ? menu.icon : menu.icon.ios,
          items: menu.items,
        }))
      : []),
  ];
  const conversationMenu: AppBarMenu = {
    title: gt("Conversation tools"),
    icon: "ellipsis",
    separateBackground: false,
    items: toolItems,
  };

  const title = (
    <>
      <AppText
        className="font-t3-semibold text-foreground"
        style={{ fontSize: 15, lineHeight: 16 }}
        numberOfLines={2}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {props.title}
      </AppText>
      {localizedSubtitle ? (
        <AppText
          className="text-foreground-muted"
          style={{ fontSize: 11, lineHeight: 12 }}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
        >
          {localizedSubtitle}
        </AppText>
      ) : null}
    </>
  );

  return (
    <AppBar
      title={props.title}
      subtitle={Platform.OS === "ios" ? undefined : localizedSubtitle}
      iosTitleContent={
        Platform.OS !== "ios" ? undefined : props.onOpenQuota && props.connected !== undefined ? (
          <ConversationTitleButton
            title={props.title}
            host={props.host ?? null}
            connected={props.connected}
            status={props.status}
            onOpen={props.onOpenQuota}
          />
        ) : (
          title
        )
      }
      optionsVersion={[localizedSubtitle, props.connected, props.host, props.status]}
      onBackToList={goBack}
      onCompose={props.draft ? undefined : startNewTask}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt("Return to chat"),
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={props.draft ? [props.draft.transfer, ...actions] : actions}
      menus={
        toolItems.length > 0 ? [...(useCompactToolsMenu ? [] : menus), conversationMenu] : menus
      }
      hideBottomBorder
    />
  );
}
