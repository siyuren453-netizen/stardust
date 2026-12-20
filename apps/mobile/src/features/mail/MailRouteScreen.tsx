import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useMemo } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { MailScreen } from "../../custom/MailScreen";
import { resolveMobileCustomApiConnection } from "../../custom/customApiClient";
import { usePreparedConnection } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useRequestedToolHost, useToolHostSelection } from "../layout/workspace/ToolHost";
import { startOpeningDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useTabScreenActive } from "../../lib/useTabScreenActive";

export type MailRouteParams = { readonly environmentId?: string | string[] };

export function MailRouteScreen({ route }: StaticScreenProps<MailRouteParams | undefined>) {
  const navigation = useNavigation();
  return <MailTool requested={route.params?.environmentId} onBack={() => navigation.goBack()} />;
}

export function MailTool(props: {
  readonly requested?: string | string[] | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly active?: boolean | undefined;
}) {
  const requested = useRequestedToolHost(props.requested);
  return <MailHostSelection key={requested} initial={requested} {...props} />;
}

function MailHostSelection(props: {
  readonly initial: EnvironmentId | null;
  readonly onBack?: (() => void) | undefined;
  readonly active?: boolean | undefined;
}) {
  const { selected, choices, select } = useToolHostSelection(props.initial);
  const prepared = Option.getOrNull(
    usePreparedConnection(
      selected?.connection.phase === "connected" ? selected.environmentId : null,
    ),
  );
  const connection = useMemo(() => resolveMobileCustomApiConnection(prepared), [prepared]);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const navigation = useNavigation();
  const screenActive = useTabScreenActive();
  const onOpenButlerThread = (environmentId: EnvironmentId, threadId: string) => {
    const params = { environmentId: String(environmentId), threadId };
    startOpeningDetail({ name: "Thread", params });
    navigation.dispatch(StackActions.push("Thread", params));
  };
  return (
    <MailScreen
      key={selected?.environmentId}
      selectedEnvironmentId={selected?.environmentId ?? null}
      environmentLabel={selected?.label}
      environments={choices}
      onSelectEnvironment={select}
      onBack={props.onBack}
      onOpenButlerThread={onOpenButlerThread}
      appearance={themeAppearance}
      themeId={themeId}
      connection={connection}
      active={props.active !== false && screenActive}
    />
  );
}
