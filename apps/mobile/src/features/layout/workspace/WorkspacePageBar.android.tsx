import { NavigationContext } from "@react-navigation/native";
import { use } from "react";
import { View } from "react-native";
import { AndroidHeaderIconButton } from "../../../components/ui/AndroidScreenHeader.android";
import { AppBarMenuButton } from "../../../components/ui/AppBarMenuButton.android";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { V3PageTopBar } from "./WorkspaceDrawerContext";
import type { WorkspacePageBarProps } from "./WorkspacePageBar";

export function WorkspacePageBar(props: WorkspacePageBarProps) {
  const navigation = use(NavigationContext);
  const handleBack =
    props.onBack ?? (navigation?.canGoBack() ? () => navigation.goBack() : undefined);
  return (
    <V3PageTopBar
      title={props.title}
      titleContent={props.titleContent}
      subtitle={props.subtitle}
      onBack={handleBack}
      trailing={
        props.actions?.length || props.menus?.length ? (
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            {props.actions?.map((action) =>
              action.loading ? (
                <View
                  key={action.accessibilityLabel}
                  accessibilityLabel={action.accessibilityLabel}
                  accessibilityState={{ busy: true }}
                  className="size-12 items-center justify-center"
                >
                  <AppActivityIndicator color={action.tintColor} />
                </View>
              ) : (
                <AndroidHeaderIconButton key={action.accessibilityLabel} {...action} />
              ),
            )}
            {props.menus?.map((menu) => (
              <AppBarMenuButton key={menu.title} menu={menu} />
            ))}
          </View>
        ) : undefined
      }
    />
  );
}
