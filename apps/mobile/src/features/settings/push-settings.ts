import { StackActions } from "@react-navigation/native";
import type { SettingsPageName, SettingsPageArgs } from "./settings-navigation";

/** Drills into a settings page while preserving the caller beneath it. */
export function pushSettings<Name extends SettingsPageName>(
  navigation: { dispatch: (action: ReturnType<typeof StackActions.push>) => void },
  page: Name,
  ...[params]: SettingsPageArgs<Name>
) {
  navigation.dispatch(StackActions.push(page, params));
}
