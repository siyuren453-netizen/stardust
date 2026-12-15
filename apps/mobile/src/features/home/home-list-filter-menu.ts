import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { msg } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { m, type MessageResolver } from "../../i18n/messages";
import {
  buildMobileMachineContext,
  resolveProjectGroupMachineLabel,
} from "../../lib/machineLabels";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import type { HomeProjectScope } from "./homeThreadList";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export function homeListFilterEnvironments(
  environments: ReadonlyArray<WorkspaceEnvironment>,
  options?: { readonly includeDisabled: boolean },
) {
  return Arr.sort(
    environments
      .filter((environment) => options?.includeDisabled || environment.isEnabled)
      .map((environment) => ({
        environmentId: environment.environmentId,
        label: environment.environmentLabel,
        connectionState: environment.connectionState,
      })),
    Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
  );
}

export interface HomeListFilterMenuProject {
  readonly key: string;
  readonly label: string;
}

function duplicateLabels(labels: readonly string[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const label of labels) {
    if (seen.has(label)) duplicates.add(label);
    seen.add(label);
  }
  return duplicates;
}

export function homeListFilterProjects(
  scopes: readonly HomeProjectScope[],
  environments: readonly HomeListFilterMenuEnvironment[],
  resolve: MessageResolver = m,
): HomeListFilterMenuProject[] {
  const groups = pickableProjectGroups(scopes);
  const context = buildMobileMachineContext(environments);
  const duplicateTitles = duplicateLabels(groups.map((group) => group.title));
  const candidates = groups.map((group) => {
    if (!duplicateTitles.has(group.title)) return group.title;
    const machine = resolveProjectGroupMachineLabel(
      { environmentIds: group.projectRefs.map((ref) => ref.environmentId), context },
      resolve,
    );
    return machine ? `${group.title} · ${machine}` : group.title;
  });
  const duplicates = duplicateLabels(candidates);
  return groups.map(({ key, representative }, index) => {
    const label = candidates[index]!;
    return {
      key,
      label: duplicates.has(label) ? `${label} · ${representative.workspaceRoot}` : label,
    };
  });
}

export function buildHomeListFilterMenuItems(
  props: {
    readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
    readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
    readonly selectedEnvironmentId: EnvironmentId | null;
    readonly selectedProjectKey: string | null;
    readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
    readonly onProjectChange: (projectKey: string | null) => void;
  },
  resolve: MessageResolver = m,
): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = [
    {
      id: "environment",
      title: resolve(msg("Environment", { $context: "filter menu heading" })),
      items: [
        {
          id: "environment:all",
          title: resolve(msg("All environments")),
          subtitle: resolve(msg("Show threads from every environment")),
          selected: props.selectedEnvironmentId === null,
          onPress: () => props.onEnvironmentChange(null),
        },
        ...props.environments.map((environment) => ({
          id: `environment:${environment.environmentId}`,
          title: environment.label,
          selected: props.selectedEnvironmentId === environment.environmentId,
          onPress: () => props.onEnvironmentChange(environment.environmentId),
        })),
      ],
    },
  ];

  if (props.projects.length > 0) {
    items.push({
      id: "project",
      title: resolve(msg("Project", { $context: "filter menu heading" })),
      items: [
        {
          id: "project:all",
          title: resolve(msg("All projects")),
          subtitle: resolve(msg("Show threads from every project")),
          selected: props.selectedProjectKey === null,
          onPress: () => props.onProjectChange(null),
        },
        ...props.projects.map((project) => ({
          id: `project:${project.key}`,
          title: project.label,
          selected: props.selectedProjectKey === project.key,
          onPress: () => props.onProjectChange(project.key),
        })),
      ],
    });
  }

  return items;
}
