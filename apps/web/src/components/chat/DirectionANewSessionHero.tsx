import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  ProviderDriverKind,
  type ModelSelection,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type ScopedProjectRef,
  type ServerProvider,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FolderIcon } from "lucide-react";
import { openCommandPalette } from "~/commandPaletteBus";
import { useComposerDraftStore, type DraftId } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useClientSettings } from "~/hooks/useSettings";
import { moveDraftToProject } from "~/lib/moveDraftToProject";
import { humanizeModelSlug } from "~/lib/humanizeModelSlug";
import type { ProviderInstanceEntry } from "~/providerInstances";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useUiStateStore } from "~/uiStateStore";
import { orderItemsByPreferredIds } from "../LegacySidebar.logic";
import { buildDeduplicatedRecentProjects } from "./DirectionAContextInspector";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { useTraitsSelection } from "./TraitsPicker";

const PREFERRED_PROVIDER_ORDER: ReadonlyArray<string> = [
  "claudeAgent",
  "codex",
  "antigravity",
  "acpRegistry",
  "cursor",
  "opencode",
  "grok",
  "kiro",
  "pi",
];

const PRODUCT_NAMES: Readonly<Record<string, string>> = {
  claudeAgent: "Claude",
  codex: "Codex",
  antigravity: "Gemini",
  cursor: "Cursor",
  opencode: "OpenCode",
  grok: "Grok",
  kiro: "Kiro",
};

function shortProductName(entry: ProviderInstanceEntry): string {
  const mapped = PRODUCT_NAMES[entry.driverKind];
  if (mapped) return mapped;
  if (entry.driverKind === "acpRegistry" && /devin/i.test(entry.displayName)) {
    return entry.displayName.replace(/\s*\(.*\)$/, "").trim() || entry.displayName;
  }
  return entry.displayName;
}

function defaultModelLabelForEntry(
  entry: ProviderInstanceEntry,
  activeInstanceId: ProviderInstanceId | null,
  activeModel: string | null,
): { readonly slug: string; readonly label: string } {
  const models = entry.models;
  const chosenSlug =
    entry.instanceId === activeInstanceId && activeModel
      ? activeModel
      : (models.find((model) => model.isDefault)?.slug ?? models[0]?.slug ?? "");
  const matched = models.find((model) => model.slug === chosenSlug);
  const label =
    matched?.name ??
    (chosenSlug ? (humanizeModelSlug(chosenSlug) ?? chosenSlug) : entry.displayName);
  return { slug: chosenSlug, label };
}

function selectFourProviderCards(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  activeInstanceId: ProviderInstanceId | null,
): ReadonlyArray<ProviderInstanceEntry> {
  const enabled = entries.filter((entry) => entry.enabled);
  const pool = enabled.length > 0 ? enabled : entries;
  const byFamily = new Map<string, ProviderInstanceEntry>();

  for (const entry of pool) {
    const familyKey =
      entry.driverKind === "acpRegistry"
        ? `acp:${entry.acpRegistryAgentId ?? entry.instanceId}`
        : entry.driverKind;
    const existing = byFamily.get(familyKey);
    if (
      !existing ||
      entry.instanceId === activeInstanceId ||
      (entry.isAvailable && !existing.isAvailable)
    ) {
      byFamily.set(familyKey, entry);
    }
  }

  return [...byFamily.values()]
    .toSorted((a, b) => {
      const aRank = PREFERRED_PROVIDER_ORDER.indexOf(a.driverKind);
      const bRank = PREFERRED_PROVIDER_ORDER.indexOf(b.driverKind);
      const safeA = aRank === -1 ? 99 : aRank;
      const safeB = bRank === -1 ? 99 : bRank;
      return safeA - safeB || a.displayName.localeCompare(b.displayName);
    })
    .slice(0, 4);
}

type EffortTier = "low" | "medium" | "high";

function resolveEffortOptionId(
  options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
  tier: EffortTier,
): string | null {
  if (options.length === 0) return null;
  const ids = options.map((opt) => opt.id.toLowerCase());
  const findExact = (candidates: ReadonlyArray<string>) => {
    for (const candidate of candidates) {
      const idx = ids.indexOf(candidate);
      if (idx >= 0) return options[idx]!.id;
    }
    return null;
  };
  if (tier === "low") {
    return findExact(["low", "minimal", "none", "fast"]) ?? options[0]!.id;
  }
  if (tier === "medium") {
    return (
      findExact(["medium", "med", "default", "normal", "balanced"]) ??
      options[Math.floor((options.length - 1) / 2)]!.id
    );
  }
  return findExact(["high", "xhigh", "max", "ultrathink"]) ?? options.at(-1)!.id;
}

function classifyEffortTier(
  currentValue: string,
  options: ReadonlyArray<{ readonly id: string; readonly label: string }>,
): EffortTier {
  const normalized = currentValue.toLowerCase();
  if (normalized === "low" || normalized === "minimal" || normalized === "none") return "low";
  if (normalized === "medium" || normalized === "med" || normalized === "normal") return "medium";
  if (
    normalized === "high" ||
    normalized === "xhigh" ||
    normalized === "max" ||
    normalized === "ultrathink"
  ) {
    return "high";
  }
  const index = options.findIndex((opt) => opt.id === currentValue);
  if (index <= 0) return "low";
  if (index >= options.length - 1) return "high";
  return "medium";
}

export function DirectionANewSessionHero({
  draftId,
  activeProject,
  activeProjectRef,
  providerInstanceEntries,
  activeProviderStatus,
  activeProviderInstanceId,
  activeModel,
  reportedModelSelection,
  onProviderModelSelect,
  onModelSlotRef,
}: {
  readonly draftId: DraftId | null;
  readonly activeProject: EnvironmentProject | null;
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly activeProviderStatus: ServerProvider | null;
  readonly activeProviderInstanceId: ProviderInstanceId | null;
  readonly activeModel: string | null;
  readonly reportedModelSelection?: ModelSelection | null | undefined;
  readonly onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean },
  ) => void;
  readonly onModelSlotRef: (node: HTMLDivElement | null) => void;
}) {
  const gt = useGT();
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const { environments } = useEnvironments();
  const openProjectDraft = useNewThreadHandler();
  const sidebarProjectSortOrder = useClientSettings((settings) => settings.sidebarProjectSortOrder);
  const projectOrder = useUiStateStore((state) => state.projectOrder);
  const draftModelOptions = useComposerDraftStore(
    (store): ReadonlyArray<ProviderOptionSelection> | undefined => {
      if (!draftId || !activeProviderInstanceId) return undefined;
      const draft = store.getComposerDraft(draftId);
      return draft?.modelSelectionByProvider[activeProviderInstanceId]?.options;
    },
  );

  const scratchRootFor = (environmentId: string) =>
    environments.find((e) => e.environmentId === environmentId)?.serverConfig?.scratchWorkspaceRoot;

  const dedupedProjects = buildDeduplicatedRecentProjects(
    projects,
    threads,
    scratchRootFor,
    activeProject,
  );
  const orderedProjects =
    sidebarProjectSortOrder === "manual" && projectOrder.length > 0
      ? orderItemsByPreferredIds({
          items: dedupedProjects,
          preferredIds: projectOrder,
          getId: (entry) => `${entry.project.environmentId}:${entry.project.workspaceRoot}`,
        })
      : dedupedProjects;
  const recentProjects = orderedProjects.slice(0, 5);

  const providerCards = selectFourProviderCards(providerInstanceEntries, activeProviderInstanceId);
  const activeEntry =
    providerInstanceEntries.find((entry) => entry.instanceId === activeProviderInstanceId) ??
    providerCards[0] ??
    null;

  const traits = useTraitsSelection({
    provider:
      activeEntry?.driverKind ??
      activeProviderStatus?.driver ??
      ProviderDriverKind.make("claudeAgent"),
    ...(activeEntry ? { instanceId: activeEntry.instanceId } : {}),
    ...(draftId ? { draftId } : {}),
    models: activeEntry?.models ?? activeProviderStatus?.models ?? [],
    model: activeModel,
    modelOptions: draftModelOptions,
    reportedModelSelection,
  });

  const effortDescriptor = traits.primarySelectDescriptor;
  const effortOptions = effortDescriptor?.options ?? [];
  const currentEffortValue = effortDescriptor ? traits.selectValue(effortDescriptor) : "";
  const activeEffortTier: EffortTier = effortDescriptor
    ? classifyEffortTier(currentEffortValue, effortOptions)
    : "high";

  const selectProject = (project: EnvironmentProject) => {
    if (!draftId || !moveDraftToProject(draftId, project)) {
      void openProjectDraft(scopeProjectRef(project.environmentId, project.id));
    }
  };

  return (
    <div className="a-new-hero-sections" data-a-new-session-hero="">
      <header className="flex items-center">
        <h1 className="a-new-title">{gt("Start a new session")}</h1>
      </header>

      <section className="a-field-group" aria-label={gt("Project")}>
        <div className="a-field-label">
          <span>{gt("Project")}</span>
        </div>
        <div className="a-proj-chips" role="group" aria-label={gt("Recent projects")}>
          {recentProjects.map((entry) => {
            const pressed =
              activeProjectRef !== null &&
              activeProjectRef.environmentId === entry.project.environmentId &&
              activeProjectRef.projectId === entry.project.id;
            return (
              <button
                key={entry.key}
                type="button"
                className="a-proj-chip"
                aria-pressed={pressed}
                onClick={() => selectProject(entry.project)}
              >
                <FolderIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="truncate">{entry.shortName}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="a-btn-ghost"
            onClick={() => openCommandPalette({ open: "add-project", draftId })}
          >
            <span>{gt("Choose another folder…")}</span>
          </button>
        </div>
      </section>

      {providerCards.length > 0 ? (
        <section className="a-field-group" aria-label={gt("Agent and model")}>
          <div className="a-field-label">
            <span>{gt("Agent and model")}</span>
          </div>
          <div className="a-provider-grid" role="group" aria-label={gt("Choose agent")}>
            {providerCards.map((entry) => {
              const selected = entry.instanceId === activeProviderInstanceId;
              const { slug, label } = defaultModelLabelForEntry(
                entry,
                activeProviderInstanceId,
                activeModel,
              );
              const productName = shortProductName(entry);
              return (
                <button
                  key={entry.instanceId}
                  type="button"
                  className="a-provider-card"
                  aria-pressed={selected}
                  disabled={!entry.isAvailable && !selected}
                  onClick={() => {
                    if (slug) {
                      onProviderModelSelect(entry.instanceId, slug, { focusComposer: false });
                    }
                  }}
                >
                  <span className="a-provider-top">
                    <ProviderInstanceIcon
                      driverKind={entry.driverKind}
                      displayName={productName}
                      accentColor={entry.accentColor}
                      acpRegistryAgentId={entry.acpRegistryAgentId}
                      acpRegistryIconUrl={entry.acpRegistryIconUrl}
                      showBadge={false}
                      size="compact"
                      iconClassName="size-4.5"
                    />
                    <span className="truncate">{productName}</span>
                  </span>
                  <span className="a-provider-model truncate">{label}</span>
                </button>
              );
            })}
          </div>

          <div className="a-effort-row">
            <div className="a-effort-group">
              <span className="a-effort-label">{gt("Specific model")}</span>
              <div
                ref={onModelSlotRef}
                data-chat-header-model-slot="true"
                data-new-session-model-slot="true"
                className="inline-flex min-w-0 items-center"
              />
            </div>

            <div className="a-effort-group">
              <span className="a-effort-label">{gt("Thinking depth")}</span>
              <div className="a-effort-seg" role="group" aria-label={gt("Thinking depth")}>
                {(
                  [
                    { tier: "low", label: gt("Low") },
                    { tier: "medium", label: gt("Medium") },
                    { tier: "high", label: gt("High") },
                  ] as const
                ).map(({ tier, label }) => {
                  const targetOptionId = effortDescriptor
                    ? resolveEffortOptionId(effortOptions, tier)
                    : null;
                  return (
                    <button
                      key={tier}
                      type="button"
                      className="a-effort-btn"
                      aria-pressed={activeEffortTier === tier}
                      disabled={!effortDescriptor || targetOptionId === null}
                      onClick={() => {
                        if (effortDescriptor && targetOptionId) {
                          traits.changeSelect(effortDescriptor, targetOptionId);
                        }
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
