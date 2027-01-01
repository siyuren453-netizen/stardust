import { ConversationTitleButton } from "../../components/ConversationTitleButton";
import { Platform, View } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { DrawerMenuButton } from "../layout/workspace/WorkspaceDrawerContext";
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

  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const showStandaloneFilesAction = props.hasThreadCwd && layout.usesSplitView;
  const actions: AppBarAction[] = showStandaloneFilesAction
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

  const useCompactToolsMenu = !props.draft || (Platform.OS === "ios" && !layout.usesSplitView);
  const conversationTools = props.conversationTools ?? [];
  const toolItems: AppBarMenuItem[] = [
    ...conversationTools,
    ...(props.hasThreadCwd && !layout.usesSplitView
      ? [
          {
            id: "toggle-files",
            title: filesVisible ? gt("Close files") : gt("Open files"),
            icon: "folder",
            selected: filesVisible,
            disabled: !props.gitControls.canOpenFiles,
            onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
          },
        ]
      : []),
    ...(Platform.OS === "android" && !layout.usesSplitView && !props.draft
      ? [
          {
            id: "new-thread",
            title: gt("New thread"),
            icon: "square.and.pencil",
            onPress: startNewTask,
          },
        ]
      : []),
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

  const title =
    props.onOpenQuota && props.connected !== undefined ? (
      <ConversationTitleButton
        title={props.title}
        host={localizedSubtitle}
        connected={props.connected}
        status={props.status}
        onOpen={props.onOpenQuota}
      />
    ) : (
      <View className="min-w-0 justify-center">
        <AppText
          className="font-t3-medium text-base text-center text-foreground"
          style={{ lineHeight: 22 }}
          numberOfLines={localizedSubtitle ? 1 : 2}
          maxFontSizeMultiplier={1.1}
        >
          {props.title}
        </AppText>
        {localizedSubtitle ? (
          <AppText
            className="text-xs text-center text-foreground-secondary"
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
          >
            {localizedSubtitle}
          </AppText>
        ) : null}
      </View>
    );

  return (
    <AppBar
      title={props.title}
      titleContent={title}
      iosTitleContent={title}
      leading={
        Platform.OS === "android" &&
        !layout.usesSplitView &&
        !props.draft &&
        !props.onReturnToThread ? (
          <DrawerMenuButton />
        ) : undefined
      }
      optionsVersion={[localizedSubtitle, props.connected, props.status]}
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
