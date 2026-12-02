import { Children, createContext, Fragment, isValidElement, use, type ComponentProps } from "react";
import { StyleSheet, View } from "react-native";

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
    /** Opt-in for full-bleed scroll lists (like the root Settings tab) so cards sit at 16pt and titles at 32pt. */
    readonly edgeToEdge?: boolean;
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

  const dividedItems = props.showDividers ? Children.toArray(props.children) : null;
  const insetLeft = props.dividerInsetLeft ?? 53;

  if (themeId !== "rainy-window") {
    return (
      <ListSection
        title={props.title}
        titleIcon={props.titleIcon}
        trailing={props.trailing}
        footer={props.footer}
      >
        {dividedItems
          ? dividedItems.map((child, index) => {
              const key = isValidElement(child) && child.key !== null ? child.key : index;
              return (
                <Fragment key={key}>
                  {index > 0 ? (
                    <View
                      className="bg-border-subtle"
                      style={{
                        height: StyleSheet.hairlineWidth,
                        marginLeft: insetLeft,
                      }}
                    />
                  ) : null}
                  {child}
                </Fragment>
              );
            })
          : props.children}
      </ListSection>
    );
  }

  const tokens = getGlimmerDepthTokens(themeAppearance);
  const cardStyle = getGlimmerDepthCardStyle(themeAppearance, "group", 24);
  const edgeToEdge = props.edgeToEdge === true;

  return (
    <View style={edgeToEdge ? undefined : { gap: 8 }}>
      {props.title ? (
        <View
          className="flex-row items-center justify-between gap-3"
          style={edgeToEdge ? { marginHorizontal: 32, marginTop: 22 } : { paddingHorizontal: 16 }}
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            {props.titleIcon}
            <Text
              style={{
                flexShrink: 1,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "400",
                color: tokens.t2,
              }}
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View
        className="overflow-hidden border-continuous"
        style={[
          cardStyle,
          edgeToEdge
            ? {
                marginHorizontal: 16,
                marginTop: props.title ? 8 : 14,
              }
            : null,
        ]}
      >
        {dividedItems
          ? dividedItems.map((child, index) => {
              const key = isValidElement(child) && child.key !== null ? child.key : index;
              return (
                <Fragment key={key}>
                  {index > 0 ? (
                    <View
                      style={{
                        height: 1,
                        backgroundColor: tokens.line,
                        marginLeft: insetLeft,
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
        <Text
          style={{
            fontSize: 12,
            lineHeight: 17,
            color: tokens.t3,
            ...(edgeToEdge ? { marginHorizontal: 32, marginTop: 8 } : { paddingHorizontal: 16 }),
          }}
        >
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
