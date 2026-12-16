import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import {
  DEFAULT_HIDDEN_NAVIGATION_TABS,
  PRIMARY_TAB_COUNT,
  moveNavigationTab,
  resolveStoredHiddenNavigationTabs,
  navigationCustomizationAvailable,
  toggleNavigationTabVisibility,
} from "../layout/workspace/navigation-tab-order";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useEnabledNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { resolveWorkspaceTabOrder } from "../layout/workspace/workspace-tabs-state";

export function SettingsNavigationRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const savedOrder = useNavigationTabOrder();
  const { layout } = useAdaptiveWorkspaceLayout();
  const capacity = Platform.OS === "android" && layout.usesSplitView ? 5 : PRIMARY_TAB_COUNT;
  const enabled = useEnabledNavigationTabs();
  const order = savedOrder.filter((tab) => enabled.includes(tab));
  const preferences = useAtomValue(mobilePreferencesAtom);
  // A shared tab can be temporarily out of the bar while still enabled by the user.
  const hidden = resolveStoredHiddenNavigationTabs(
    AsyncResult.isSuccess(preferences) ? preferences.value.hiddenWorkspaceTabs : undefined,
  );
  const customizable = navigationCustomizationAvailable();
  const ready = customizable && AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const save = useAtomCommand(saveMobilePreferences);
  return (
    <SettingsScreen title={gt("Navigation tabs")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-4 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <Text className="px-2 text-sm text-foreground-muted">
          {customizable
            ? gt(
                "The first {count} enabled sections appear in navigation. Find the rest in Me. Your order is saved on this device.",
                { count: capacity },
              )
            : gt("Tab customization becomes available when there are five sections, including Me.")}
        </Text>
        <SettingsSection title={gt("Tab order")} showDividers>
          {order.map((tab, index) => {
            const label = m(WORKSPACE_TAB_LABELS[tab]);
            const isHidden = hidden.includes(tab);
            const position = enabled.indexOf(tab);
            const pinned = position >= 0 && position < capacity;
            return (
              <View key={tab} className="flex-row flex-wrap items-center gap-x-1 pl-4 pr-2 py-2">
                <View className="grow basis-28 flex-row items-center gap-2">
                  <SymbolView
                    name={NAVIGATION_TAB_ICONS[tab]}
                    size={22}
                    tintColorClassName={pinned ? "accent-primary" : "accent-icon"}
                  />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text>{label}</Text>
                    <Text
                      className={
                        pinned ? "text-xs text-primary-text" : "text-xs text-foreground-muted"
                      }
                    >
                      {isHidden
                        ? gt("Hidden", { $context: "navigation tab visibility status" })
                        : position < 0
                          ? gt("Shared tab")
                          : pinned
                            ? gt("Tab {position}", { position: position + 1 })
                            : gt("Me", { $context: "personal settings tab" })}
                    </Text>
                  </View>
                </View>
                <View className="ml-auto flex-row items-center">
                  <IconButton
                    icon={isHidden ? "eye.slash" : "eye"}
                    accessibilityLabel={
                      isHidden ? gt("Show {tab}", { tab: label }) : gt("Hide {tab}", { tab: label })
                    }
                    disabled={!ready}
                    onPress={() => {
                      void save({
                        transform: (current) => ({
                          hiddenWorkspaceTabs: toggleNavigationTabVisibility(
                            current.hiddenWorkspaceTabs,
                            tab,
                          ),
                        }),
                      });
                    }}
                  />
                  <IconButton
                    icon="arrow.up"
                    accessibilityLabel={gt("Move {tab} up", { tab: label })}
                    disabled={!ready || index === 0}
                    onPress={() => {
                      void save({
                        transform: (current) => ({
                          workspaceTabOrder: moveNavigationTab(
                            resolveWorkspaceTabOrder(current.workspaceTabOrder),
                            tab,
                            index - 1,
                          ),
                        }),
                      });
                    }}
                  />
                  <IconButton
                    icon="arrow.down"
                    accessibilityLabel={gt("Move {tab} down", { tab: label })}
                    disabled={!ready || index === order.length - 1}
                    onPress={() => {
                      void save({
                        transform: (current) => ({
                          workspaceTabOrder: moveNavigationTab(
                            resolveWorkspaceTabOrder(current.workspaceTabOrder),
                            tab,
                            index + 1,
                          ),
                        }),
                      });
                    }}
                  />
                </View>
              </View>
            );
          })}
        </SettingsSection>
        <Button
          label={gt("Reset tabs")}
          tone="text"
          disabled={!ready}
          onPress={() => {
            void save({
              workspaceTabOrder: [],
              hiddenWorkspaceTabs: [...DEFAULT_HIDDEN_NAVIGATION_TABS],
            });
          }}
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
