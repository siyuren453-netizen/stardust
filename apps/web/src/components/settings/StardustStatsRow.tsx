import { useUiText } from "../../i18n/useUiText";
import { useStardustStats } from "../../state/stardustStats";
import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";

export function StardustStatsRow() {
  const copy = useUiText();
  const enabled = useStardustStats((s) => s.enabled);
  const setEnabled = useStardustStats((s) => s.setEnabled);
  return (
    <SettingsRow
      title={copy("Count me as an active Stardust user")}
      description={copy(
        "Off by default. Sends a random install ID, app version, OS type and CPU architecture to xiaoxin666.cn once a day.",
      )}
      control={
        <Switch
          aria-label={copy("Count me as an active Stardust user")}
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(Boolean(checked))}
        />
      }
    />
  );
}
