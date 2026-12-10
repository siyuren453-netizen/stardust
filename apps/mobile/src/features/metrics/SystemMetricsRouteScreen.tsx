import type { SystemMetricsScreenProps } from "../../custom/systemMetricsPresentation";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import * as Option from "effect/Option";
import { SystemMetricsScreen } from "../../custom/SystemMetricsScreen";
import { resolveMobileSystemMetricsConnection } from "../../custom/systemMetrics";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ToolHost } from "../layout/workspace/ToolHost";

export type SystemMetricsRouteParams = { readonly environmentId?: string | string[] };

export function SystemMetricsRouteScreen({
  route,
}: StaticScreenProps<SystemMetricsRouteParams | undefined>) {
  const navigation = useNavigation();
  return (
    <SystemMetricsTool requested={route.params?.environmentId} onBack={() => navigation.goBack()} />
  );
}

export function SystemMetricsTool(props: {
  requested?: string | string[] | undefined;
  onBack?: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <ToolHost title={gt("System metrics")} requested={props.requested}>
      {(host) => (
        <ConnectedSystemMetrics
          selectedEnvironmentId={host.environmentId}
          environmentLabel={host.label}
          environments={host.environments}
          onSelectEnvironment={host.select}
          onBack={props.onBack}
        />
      )}
    </ToolHost>
  );
}

function ConnectedSystemMetrics(
  props: Pick<
    SystemMetricsScreenProps,
    "selectedEnvironmentId" | "environmentLabel" | "environments" | "onSelectEnvironment" | "onBack"
  >,
) {
  const prepared = usePreparedConnection(props.selectedEnvironmentId ?? null);
  const { themeId, themeAppearance } = useAppearancePreferences();
  return (
    <SystemMetricsScreen
      {...props}
      appearance={themeAppearance}
      isRainyWindow={themeId === "rainy-window"}
      connection={resolveMobileSystemMetricsConnection(Option.getOrNull(prepared))}
    />
  );
}
