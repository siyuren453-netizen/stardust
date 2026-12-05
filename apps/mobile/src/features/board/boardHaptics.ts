import * as Haptics from "expo-haptics";

export function triggerLightSelectionHaptic() {
  void Haptics.selectionAsync().catch(() => undefined);
}
