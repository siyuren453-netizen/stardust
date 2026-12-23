import { useGT } from "gt-react-native";
import { Box, Icon, IconButton, RNHostView, TopAppBar } from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  height as composeHeight,
  semantics,
  size,
} from "@expo/ui/jetpack-compose/modifiers";
import type { MenuAction } from "@react-native-menu/menu";
import {
  createContext,
  use,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { GLIMMER_TABULAR_NUM_STYLE, getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { AndroidHeaderIconButton } from "./AndroidScreenHeader.android";
import { AppActivityIndicator } from "./AppActivityIndicator";
import type { AppBarAction } from "./AppBar.types";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import { NativeAppBar } from "./NativeAppBar.android";
import { NativeThemeHost } from "./NativeThemeHost.android";
import { useControlTheme } from "./useControlTheme";
import { useToolbarLayout } from "./useToolbarLayout";

const SEARCH_ICON = require("../../../assets/icons/search.xml");
const FILTER_ICON = require("../../../assets/icons/filter.xml");
const FILTER_FILLED_ICON = require("../../../assets/icons/filter-filled.xml");
// Material TopAppBar: 48dp icon buttons, the last one 4dp from the end.
const ACTION_SIZE = 48;
const ACTION_END_INSET = 4;

export interface WorkspaceAppBarProps {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly onBack?: () => void;
  /** Shown in the right-edge action slots on tabs without native search. */
  readonly actions?: ReadonlyArray<AppBarAction>;
  readonly search?: {
    readonly accessibilityLabel: string;
    readonly active: boolean;
    readonly field: ReactNode;
    readonly onOpen: () => void;
    readonly onClose: () => void;
  };
  /** Stays trailing while searching, so it never moves and still narrows the results. */
  readonly filter?: {
    readonly accessibilityLabel: string;
    readonly disabled?: boolean;
    readonly customized: boolean;
    readonly actions: MenuAction[];
    readonly onSelect: (id: string) => void;
  };
}

function createWorkspaceAppBarStore() {
  let owner: object | null = null;
  let content: WorkspaceAppBarProps | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => content,
    set: (nextOwner: object, next: WorkspaceAppBarProps) => {
      owner = nextOwner;
      content = next;
      emit();
    },
    clear: (previousOwner: object) => {
      if (owner !== previousOwner) return;
      owner = null;
      content = null;
      emit();
    },
  };
}

const WorkspaceAppBarStoreContext = createContext<ReturnType<
  typeof createWorkspaceAppBarStore
> | null>(null);

/**
 * Hosts one app bar above a set of workspace tab panes. Hidden panes lay out at zero size, and a
 * Compose bar inside one takes frames to measure again when it returns, so the bar lives here and
 * the visible tab projects its contents into it.
 */
export function WorkspaceAppBarScope(props: {
  readonly children: ReactNode;
  /** Off, panes draw their own bars; the children keep their place so toggling keeps their state. */
  readonly enabled?: boolean;
}) {
  const [store] = useState(createWorkspaceAppBarStore);
  const enabled = props.enabled ?? true;
  return (
    <WorkspaceAppBarStoreContext value={enabled ? store : null}>
      {enabled ? <WorkspaceAppBarHost /> : null}
      {props.children}
    </WorkspaceAppBarStoreContext>
  );
}

function WorkspaceAppBarHost() {
  const store = use(WorkspaceAppBarStoreContext)!;
  const content = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (content === null) return null;
  return <WorkspaceAppBarView {...content} hosted />;
}

export function useHasWorkspaceAppBar() {
  return use(WorkspaceAppBarStoreContext) !== null;
}

/** Shows a tab's header in the enclosing scope's bar, or inline outside one. */
export function WorkspaceAppBar(props: WorkspaceAppBarProps) {
  const store = use(WorkspaceAppBarStoreContext);
  const [owner] = useState(() => ({}));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- projects this tab's header into the out-of-tree workspace bar after every commit
  useLayoutEffect(() => {
    store?.set(owner, props);
  });
  // Hidden panes destroy their effects, so the tab leaving the screen releases the bar.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the workspace bar when this tab hides or unmounts
  useLayoutEffect(() => (store ? () => store.clear(owner) : undefined), [store, owner]);
  return store ? null : <WorkspaceAppBarView {...props} />;
}

/**
 * Every tab draws the same bar, so a switch only changes its contents. The actions are Compose nodes
 * and the title host keeps one height: React Native content hosted in Compose lags Compose's layout
 * by a frame whenever its size changes, which showed as the filter jumping between tabs.
 */
function WorkspaceAppBarView(props: WorkspaceAppBarProps & { readonly hosted?: boolean }) {
  const gt = useGT();
  const { search, filter } = props;
  const searching = search?.active === true;
  const { colors } = useControlTheme();
  const { themeId, themeAppearance, themeVariables } = useAppearancePreferences();
  const isRainyWindow = themeId === "rainy-window";
  const rainyTokens = isRainyWindow ? getGlimmerDepthTokens(themeAppearance, themeVariables) : null;
  const tint = colors["--color-header-foreground"];
  const filterTint = filter
    ? filter.customized && rainyTokens
      ? rainyTokens.lampText
      : tint
    : "transparent";
  const { height, paddingTop, paddingBottom } = useToolbarLayout();
  const backButton = props.onBack ? (
    <AndroidHeaderIconButton
      accessibilityLabel={gt("Navigate up")}
      icon="arrow.left"
      onPress={props.onBack}
    />
  ) : undefined;
  const trailingActions =
    !searching && props.actions?.length
      ? props.actions.filter((action) => !action.overflowOnly).slice(0, filter || search ? 1 : 2)
      : [];
  const trailingActionReservedWidth = trailingActions.reduce(
    (sum, action) => sum + (action.badgeText ? 76 : ACTION_SIZE),
    0,
  );
  const filterMenu = filter ? (
    <AndroidAnchoredMenu
      actions={filter.actions}
      onPressAction={({ nativeEvent }) => filter.onSelect(nativeEvent.event)}
    >
      {(open) =>
        searching ? (
          <AndroidHeaderIconButton
            accessibilityLabel={filter.accessibilityLabel}
            disabled={filter.disabled}
            icon={
              filter.customized
                ? "line.3.horizontal.decrease.circle.fill"
                : "line.3.horizontal.decrease.circle"
            }
            onPress={open}
          />
        ) : (
          // The bar draws the icon; this takes the touch so the menu can anchor to the slot.
          <Pressable
            accessibilityLabel={filter.accessibilityLabel}
            disabled={filter.disabled}
            accessibilityRole="button"
            android_ripple={{ borderless: true, radius: 20 }}
            onPress={open}
            style={{ width: ACTION_SIZE, height: ACTION_SIZE }}
          />
        )
      }
    </AndroidAnchoredMenu>
  ) : null;
  const barTitle = (
    <RNHostView matchContents={{ vertical: true }}>
      <View
        collapsable={false}
        className="justify-center"
        style={{ height: ACTION_SIZE, paddingRight: trailingActionReservedWidth }}
      >
        {props.titleContent ?? (
          <AppText textRole="title" numberOfLines={1} className="text-header-foreground">
            {props.title}
          </AppText>
        )}
      </View>
    </RNHostView>
  );
  // Both slots always exist: Expo UI applies a child insert or removal a frame before the
  // other children's new props, so changing the slot count drew the wrong glyph mid-switch.
  const nativeActions = (
    <>
      <IconButton
        enabled={search !== undefined}
        onClick={search?.onOpen}
        modifiers={[
          size(ACTION_SIZE, ACTION_SIZE),
          ...(search ? [semantics({ contentDescription: search.accessibilityLabel })] : []),
        ]}
      >
        <Icon source={SEARCH_ICON} size={24} tint={search ? tint : "transparent"} />
      </IconButton>
      <Box contentAlignment="center" modifiers={[size(ACTION_SIZE, ACTION_SIZE)]}>
        <Icon
          source={filter?.customized ? FILTER_FILLED_ICON : FILTER_ICON}
          size={24}
          tint={filterTint}
        />
      </Box>
    </>
  );
  return (
    <View
      className={isRainyWindow ? "bg-transparent" : "bg-header"}
      style={{
        paddingTop,
        paddingBottom,
        ...(isRainyWindow ? { backgroundColor: "transparent" } : undefined),
      }}
    >
      {searching ? (
        <View
          className="flex-row items-center gap-1"
          style={{ height, paddingHorizontal: ACTION_END_INSET }}
        >
          <AndroidHeaderIconButton
            accessibilityLabel={gt("Close search")}
            icon="arrow.left"
            onPress={search.onClose}
          />
          {search.field}
          {filterMenu}
        </View>
      ) : (
        <View>
          {isRainyWindow ? (
            <NativeThemeHost style={{ width: "100%", height }}>
              <TopAppBar
                windowInsets={{}}
                modifiers={[fillMaxWidth(), composeHeight(height)]}
                colors={{
                  containerColor: "transparent",
                  titleContentColor: tint,
                  navigationIconContentColor: tint,
                  actionIconContentColor: tint,
                }}
              >
                {backButton ? (
                  <TopAppBar.NavigationIcon>
                    <RNHostView matchContents>{backButton}</RNHostView>
                  </TopAppBar.NavigationIcon>
                ) : null}
                <TopAppBar.Title>{barTitle}</TopAppBar.Title>
                <TopAppBar.Actions>{nativeActions}</TopAppBar.Actions>
              </TopAppBar>
            </NativeThemeHost>
          ) : (
            <NativeAppBar
              title={barTitle}
              navigationIcon={backButton}
              nativeActions={nativeActions}
            />
          )}
          {filter ? (
            <View
              className="absolute"
              style={{ right: ACTION_END_INSET, top: (height - ACTION_SIZE) / 2 }}
            >
              {filterMenu}
            </View>
          ) : null}
          {trailingActions.length > 0 ? (
            <View
              className="absolute flex-row items-center"
              style={{
                right: ACTION_END_INSET + (filter ? ACTION_SIZE : 0) + (search ? ACTION_SIZE : 0),
                top: (height - ACTION_SIZE) / 2,
              }}
            >
              {trailingActions.map((action) => {
                const highlighted = Boolean(action.selected || action.badgeText || action.badgeDot);
                const badge = action.badgeDot ? (
                  <View
                    pointerEvents="none"
                    className="absolute right-1 top-1 size-2 rounded-full bg-primary"
                  />
                ) : null;
                return action.loading ? (
                  <View
                    key={action.accessibilityLabel}
                    accessibilityLabel={action.accessibilityLabel}
                    className="size-12 items-center justify-center"
                  >
                    <AppActivityIndicator colorClassName="accent-header-foreground" />
                  </View>
                ) : rainyTokens ? (
                  <Pressable
                    key={action.accessibilityLabel}
                    accessibilityRole="button"
                    accessibilityLabel={action.accessibilityLabel}
                    accessibilityState={{
                      disabled: Boolean(action.disabled),
                      selected: action.selected,
                    }}
                    disabled={action.disabled}
                    onPress={action.onPress}
                    style={({ pressed }) => ({
                      minWidth: ACTION_SIZE,
                      height: ACTION_SIZE,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: action.disabled ? 0.45 : pressed ? 0.72 : 1,
                    })}
                  >
                    <View
                      style={{
                        height: 36,
                        minWidth: 36,
                        paddingHorizontal: action.badgeText ? 10 : 0,
                        borderRadius: 18,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 5,
                        backgroundColor: highlighted
                          ? rainyTokens.statusAccentBg
                          : rainyTokens.isDark
                            ? "rgba(255, 255, 255, 0.08)"
                            : "rgba(255, 255, 255, 0.88)",
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: highlighted
                          ? rainyTokens.isDark
                            ? "rgba(110, 162, 255, 0.34)"
                            : "rgba(37, 99, 235, 0.28)"
                          : rainyTokens.line,
                      }}
                    >
                      <SymbolView
                        name={action.icon}
                        size={17}
                        tintColor={
                          typeof action.tintColor === "string"
                            ? action.tintColor
                            : highlighted
                              ? rainyTokens.lampText
                              : rainyTokens.t1
                        }
                        type="monochrome"
                        weight="semibold"
                      />
                      {badge}
                      {action.badgeText ? (
                        <AppText
                          textRole="micro"
                          numberOfLines={1}
                          style={[
                            GLIMMER_TABULAR_NUM_STYLE,
                            {
                              fontSize: 12,
                              lineHeight: 16,
                              fontWeight: "600",
                              color: rainyTokens.lampText,
                            },
                          ]}
                        >
                          {action.badgeText}
                        </AppText>
                      ) : null}
                    </View>
                  </Pressable>
                ) : (
                  <View key={action.accessibilityLabel}>
                    <AndroidHeaderIconButton
                      accessibilityLabel={action.accessibilityLabel}
                      disabled={action.disabled}
                      selected={action.selected}
                      icon={action.icon}
                      iconScale={action.iconScale}
                      onPress={action.onPress}
                    />
                    {badge}
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}
