import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { ScreenHeaderButton } from "./ScreenHeaderButton.android";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "./menuActionItems";
import type { AppBarMenu } from "./AppBar.types";

export function AppBarMenuButton({ menu }: { readonly menu: AppBarMenu }) {
  return (
    <AndroidAnchoredMenu
      actions={menuActionsFromAppBarItems(menu.items)}
      title={menu.status ?? menu.title}
      onPressAction={({ nativeEvent }) => {
        const action = findAppBarMenuItem(menu.items, nativeEvent.event);
        if (action && !action.disabled && !menu.disabled) action.onPress();
      }}
    >
      {(open) => (
        <ScreenHeaderButton
          accessibilityLabel={menu.title}
          icon={menu.icon}
          disabled={menu.disabled}
          onPress={open}
        />
      )}
    </AndroidAnchoredMenu>
  );
}
