import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { useNavigation, useNavigationState, useRoute } from "@react-navigation/native";
import { preferredMac, type EnvironmentId } from "@t3tools/contracts";
import { View } from "react-native";
import { AppText } from "../../../components/ui/AppText";
import { ListRow } from "../../../components/ui/ListRow";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../../state/environments";
import { resolveToolHost, toolRouteEnvironment } from "../../../lib/tool-host";
import { useWorkspaceScrollInsets } from "./useWorkspaceScrollInsets";
import { WorkspacePageBar } from "./WorkspacePageBar";

type ToolHostProps = {
  title: string;
  onBack?: (() => void) | undefined;
  requested?: string | readonly string[] | undefined;
  children: (host: {
    environmentId: EnvironmentId;
    label: string;
    environments: readonly { environmentId: EnvironmentId; label: string; connected: boolean }[];
    select: (id: EnvironmentId) => void;
  }) => ReactNode;
};

export function useRequestedToolHost(value?: string | readonly string[]) {
  const route = useRoute();
  const sessionHost = useNavigationState((state) => {
    const index = state.routes.findIndex((page) => page.key === route.key);
    const caller = state.routes[index - 1];
    if (caller?.name !== "Thread") return null;
    const params = caller.params as ReactNavigation.RootParamList["Thread"];
    return toolRouteEnvironment(params?.environmentId ?? params?.draft?.environmentId);
  });
  const { environments } = useEnvironments();
  return toolRouteEnvironment(value) ?? (preferredMac(environments) ? null : sessionHost);
}

export function ToolHost(props: ToolHostProps) {
  const requested = useRequestedToolHost(props.requested);
  return <HostSelection key={requested} {...props} initial={requested} />;
}

export function useToolHostSelection(initial: EnvironmentId | null) {
  const { environments } = useEnvironments();
  const [requested, select] = useState(initial);
  const { hosts, selected } = resolveToolHost(environments, requested);
  const choices = hosts.map((host) => ({
    environmentId: host.environmentId,
    label: host.label,
    connected: host.connection.phase === "connected",
  }));
  return { choices, selected, select };
}

function HostSelection(props: ToolHostProps & { initial: EnvironmentId | null }) {
  const gt = useGT();
  const navigation = useNavigation();
  const scrollInsets = useWorkspaceScrollInsets();
  const { choices, selected, select } = useToolHostSelection(props.initial);
  if (selected && selected.connection.phase === "connected") {
    return (
      <View key={selected.environmentId} className="flex-1">
        {props.children({
          environmentId: selected.environmentId,
          label: selected.label,
          environments: choices,
          select,
        })}
      </View>
    );
  }
  return (
    <View className="flex-1 bg-screen">
      <WorkspacePageBar title={props.title} onBack={props.onBack} />
      <ScreenScrollView style={scrollInsets} contentInsetAdjustmentBehavior="automatic">
        <AppText className="p-4 text-foreground-muted">
          {selected
            ? gt("{name} offline", { name: selected.label })
            : gt("Select a connected environment.")}
        </AppText>
        {choices.map((host) => (
          <ListRow
            key={host.environmentId}
            label={host.label}
            detail={host.connected ? gt("Online") : gt("Offline")}
            disabled={!host.connected}
            onPress={() => select(host.environmentId)}
          />
        ))}
        <ListRow
          label={choices.length ? gt("Manage host connections") : gt("Add environment")}
          onPress={() =>
            choices.length
              ? navigation.navigate("Connections")
              : navigation.navigate("ConnectionsNew")
          }
        />
      </ScreenScrollView>
    </View>
  );
}
