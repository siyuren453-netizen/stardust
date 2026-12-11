import { msg } from "gt-react";
import { m, type MessageResolver } from "~/i18n/messages";
import { useUiText } from "~/i18n/useUiText";

import { Toolbar } from "@base-ui/react/toolbar";
import { type ProviderInstanceId } from "@t3tools/contracts";
import { memo } from "react";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ChevronRightIcon, StarIcon } from "lucide-react";
import "./composerV9.css";
import type { ProviderInstanceEntry } from "../../providerInstances";

export type ModelPickerTabId = ProviderInstanceId | "favorites" | "all";

export type ModelPickerAgent = {
  key: string;
  entry: ProviderInstanceEntry;
  label: string;
  model: string | undefined;
  channel?: string | null;
  selected: boolean;
  disabled: boolean;
  reason?: string;
};

export function describeUnavailableInstance(
  entry: ProviderInstanceEntry,
  resolve: MessageResolver = m,
): string {
  const label = entry.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!entry.enabled && entry.isAvailable) || entry.status === "disabled") {
    return resolve(msg("{label}: Disabled in settings.", { label }));
  }
  if (entry.status === "ready" && entry.isAvailable) {
    return label;
  }
  const detail = entry.snapshot.message?.trim();
  if (entry.status === "error") {
    return detail
      ? resolve(msg("{label}: Unavailable. {detail}", { label, detail }))
      : resolve(msg("{label}: Unavailable.", { label }));
  }
  if (entry.status === "warning") {
    return detail
      ? resolve(msg("{label}: Limited. {detail}", { label, detail }))
      : resolve(msg("{label}: Limited.", { label }));
  }
  return detail
    ? resolve(msg("{label}: Not ready. {detail}", { label, detail }))
    : resolve(msg("{label}: Not ready.", { label }));
}

export const ModelPickerSidebar = memo(function ModelPickerSidebar(props: {
  agents: ReadonlyArray<ModelPickerAgent>;
  showFavorites: boolean;
  onSelectAgent: (agent: ModelPickerAgent) => void;
  onSelectFavorites: () => void;
}) {
  const uiText = useUiText();
  return (
    <Toolbar.Root
      data-model-picker-sidebar="true"
      data-v9-mp-agents
      aria-label={uiText("Agents")}
      orientation="vertical"
    >
      {props.showFavorites && (
        <Toolbar.Button
          data-v9-mp-agent
          data-model-picker-provider="favorites"
          onClick={props.onSelectFavorites}
        >
          <StarIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{uiText("Frequent")}</span>
          <ChevronRightIcon className="size-4 shrink-0 opacity-50" />
        </Toolbar.Button>
      )}
      {props.agents.map((agent) => {
        const { entry } = agent;
        const button = (
          <Toolbar.Button
            key={agent.key}
            data-v9-mp-agent
            data-model-picker-provider={entry.instanceId}
            aria-pressed={agent.selected}
            aria-label={agent.label}
            aria-description={agent.reason ?? agent.model}
            disabled={agent.disabled}
            focusableWhenDisabled={false}
            onClick={() => props.onSelectAgent(agent)}
          >
            <ProviderInstanceIcon
              driverKind={entry.driverKind}
              displayName={entry.displayName}
              accentColor={entry.accentColor}
              acpRegistryAgentId={entry.acpRegistryAgentId}
              acpRegistryIconUrl={entry.acpRegistryIconUrl}
              size="compact"
              className="size-4 shrink-0"
              iconClassName="size-4"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{agent.label}</span>
              <span className="block truncate text-xs opacity-70">{agent.model}</span>
            </span>
            <ChevronRightIcon className="size-4 shrink-0 opacity-50" />
          </Toolbar.Button>
        );
        return agent.reason ? (
          <Tooltip key={agent.key}>
            <TooltipTrigger render={<span className="block">{button}</span>} />
            <TooltipPopup>{agent.reason}</TooltipPopup>
          </Tooltip>
        ) : (
          button
        );
      })}
    </Toolbar.Root>
  );
});
