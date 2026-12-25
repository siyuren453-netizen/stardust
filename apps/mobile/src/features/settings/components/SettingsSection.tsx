import { Children, createContext, Fragment, isValidElement, use, type ComponentProps } from "react";
import { StyleSheet, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import type { ListSection } from "../../../components/ui/ListSection";
import { MOBILE_SHAPE } from "../../../lib/designTokens";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";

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
    /** Legacy layout prop retained for caller compatibility. */
    readonly edgeToEdge?: boolean;
  },
) {
  const sidebar = use(SettingsSidebarContext);
  const tokens = useGlimmerDepthTokens();

  if (sidebar) {
    return (
      <View className="gap-1.5">
        {props.title ? (
          <View className="flex-row items-center justify-between gap-3 px-2.5 pt-1">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              {props.titleIcon}
              <Text
                textRole="label"
                className="shrink font-t3-semibold"
                style={{ color: tokens.sectionTitleColor, letterSpacing: 0.2 }}
              >
                {props.title}
              </Text>
            </View>
            {props.trailing}
          </View>
        ) : null}
        <View>{props.children}</View>
        {props.footer ? (
          <Text textRole="label" className="px-2.5 leading-[17px]" style={{ color: tokens.t3 }}>
            {props.footer}
          </Text>
        ) : null}
      </View>
    );
  }

  const dividedItems = props.showDividers ? Children.toArray(props.children) : null;
  const insetLeft = props.dividerInsetLeft ?? 52;

  return (
    <View className="gap-2">
      {props.title || props.trailing ? (
        <View className="flex-row items-center justify-between gap-3 pt-0.5">
          <View className="min-w-0 flex-1 flex-row items-center gap-2 px-4">
            {props.titleIcon}
            {props.title ? (
              <Text
                textRole="label"
                className="shrink font-t3-semibold"
                style={{ color: tokens.sectionTitleColor, letterSpacing: 0.25 }}
              >
                {props.title}
              </Text>
            ) : null}
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View
        className="overflow-hidden border-continuous"
        style={{
          borderRadius: MOBILE_SHAPE.group,
          borderCurve: "continuous",
          backgroundColor: tokens.groupCardBg,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: tokens.hairline,
        }}
      >
        {dividedItems
          ? dividedItems.map((child, index) => {
              const key = isValidElement(child) && child.key !== null ? child.key : index;
              return (
                <Fragment key={key}>
                  {index > 0 ? (
                    <View
                      style={{
                        height: StyleSheet.hairlineWidth,
                        marginLeft: insetLeft,
                        backgroundColor: tokens.insetDividerColor,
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
        <Text textRole="label" className="px-4 leading-[17px]" style={{ color: tokens.t3 }}>
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}
