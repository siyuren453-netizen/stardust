import { Children, createContext, Fragment, isValidElement, use, type ComponentProps } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListSection } from "../../../components/ui/ListSection";
import { getGlimmerDepthCardStyle, getGlimmerDepthTokens } from "../../../lib/glimmerDepthSurface";
import { useAppearancePreferences } from "../appearance/AppearancePreferencesProvider";

/**
 * Set while the Settings list is a split view's sidebar, naming the page open beside it. Like the
 * system Settings app, the sidebar lists plain rows and highlights that page instead of cards.
 */
export const SettingsSidebarContext = createContext<{ readonly selected: string | null } | null>(
  null,
);

export function SettingsSection(
  props: ComponentProps<typeof ListSection> & {
    readonly showDividers?: boolean;
    readonly dividerInsetLeft?: number;
  },
) {
  const sidebar = use(SettingsSidebarContext);
  const { themeId, themeAppearance } = useAppearancePreferences();

  if (sidebar) {
    return (
      <View className="gap-1">
        {props.title ? (
          <View className="flex-row items-center justify-between gap-3 px-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              {props.titleIcon}
              <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
                {props.title}
              </Text>
            </View>
            {props.trailing}
          </View>
        ) : null}
        <View>{props.children}</View>
        {props.footer ? (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {props.footer}
          </Text>
        ) : null}
      </View>
    );
  }

  if (themeId !== "rainy-window") {
    return (
      <ListSection
        title={props.title}
        titleIcon={props.titleIcon}
        trailing={props.trailing}
        footer={props.footer}
      >
        {props.children}
      </ListSection>
    );
  }

  const tokens = getGlimmerDepthTokens(themeAppearance);
  const cardStyle = getGlimmerDepthCardStyle(themeAppearance, "group", 18);
  const dividedItems = props.showDividers ? Children.toArray(props.children) : null;
  const insetLeft = props.dividerInsetLeft ?? 16;

  return (
    <View className="gap-2">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              Platform.OS === "android"
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-3.5"
                : "min-w-0 flex-1 flex-row items-center gap-2 px-2.5"
            }
          >
            {props.titleIcon}
            <Text
              textRole="footnote"
              className="shrink font-t3-medium"
              style={{ color: tokens.sectionTitleColor }}
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View className="overflow-hidden border-continuous" style={cardStyle}>
        {dividedItems
          ? dividedItems.map((child, index) => {
              const key = isValidElement(child) && child.key !== null ? child.key : index;
              return (
                <Fragment key={key}>
                  {index > 0 ? (
                    <View
                      style={{
                        height: StyleSheet.hairlineWidth,
                        backgroundColor: tokens.insetDividerColor,
                        marginLeft: insetLeft,
                        marginRight: 16,
                      }}
                    />
                  ) : null}
                  {child}
                </Fragment>
              );
            })
          : props.children}
      </View>
      {props.footer ? (
        <Text textRole="footnote" className="px-3.5" style={{ color: tokens.sectionTitleColor }}>
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
