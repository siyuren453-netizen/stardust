import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { FileTransferScreen } from "../../custom/FileTransferScreen";
import { resolveMobileFileTransferConnection } from "../../custom/fileTransfer";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useRequestedToolHost, useToolHostSelection } from "../layout/workspace/ToolHost";

export type FileTransferRouteParams = { readonly environmentId?: string | string[] };

export function FileTransferRouteScreen({
  route,
}: StaticScreenProps<FileTransferRouteParams | undefined>) {
  const navigation = useNavigation();
  return (
    <FileTransferTool requested={route.params?.environmentId} onBack={() => navigation.goBack()} />
  );
}

export function FileTransferTool(props: {
  requested?: string | string[] | undefined;
  onBack?: (() => void) | undefined;
}) {
  const requested = useRequestedToolHost(props.requested);
  return <TransferHostSelection key={requested} initial={requested} onBack={props.onBack} />;
}

function TransferHostSelection(props: {
  initial: EnvironmentId | null;
  onBack?: (() => void) | undefined;
}) {
  const { selected, choices, select } = useToolHostSelection(props.initial);
  const prepared = usePreparedConnection(
    selected?.connection.phase === "connected" ? selected.environmentId : null,
  );
  const { themeId, themeAppearance } = useAppearancePreferences();
  return (
    <FileTransferScreen
      key={selected?.environmentId}
      selectedEnvironmentId={selected?.environmentId ?? null}
      environmentLabel={selected?.label}
      environments={choices}
      onSelectEnvironment={select}
      onBack={props.onBack}
      appearance={themeAppearance}
      isRainyWindow={themeId === "rainy-window"}
      connection={resolveMobileFileTransferConnection(Option.getOrNull(prepared))}
    />
  );
}
