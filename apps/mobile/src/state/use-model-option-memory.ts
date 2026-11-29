import { ProviderInstanceId, type ProviderOptionSelection } from "@t3tools/contracts";
import { appAtomRegistry } from "./atom-registry";
import {
  modelOptionMemoryAtom,
  schedulePersistComposerState,
  type ModelOptionMemoryState,
} from "./use-composer-drafts";

const DRIVER_MEMORY_KEY_PREFIX = "driver:";
const CODEX_INSTANCE_ID_RE = /^codex(?:$|[-_.:/])/i;

export type ProviderDriverLookup = (instanceId: ProviderInstanceId) => string | null;

let providerDriverLookup: ProviderDriverLookup | null = null;
const rememberedDriverByInstance = new Map<string, string>();

export function registerProviderDriverLookup(lookup: ProviderDriverLookup | null): void {
  providerDriverLookup = lookup;
}

function driverMemoryKey(driver: string): string {
  return `${DRIVER_MEMORY_KEY_PREFIX}${driver}`;
}

function resolveDriverForInstance(
  instanceId: string,
  explicitDriver?: string | null,
): string | null {
  const trimmedExplicit = explicitDriver?.trim();
  if (trimmedExplicit) {
    return trimmedExplicit;
  }
  const trimmedInstance = instanceId.trim();
  if (!trimmedInstance) {
    return null;
  }
  const lookedUp = providerDriverLookup?.(ProviderInstanceId.make(trimmedInstance))?.trim();
  if (lookedUp) {
    return lookedUp;
  }
  const cached = rememberedDriverByInstance.get(trimmedInstance);
  if (cached) {
    return cached;
  }
  if (CODEX_INSTANCE_ID_RE.test(trimmedInstance)) {
    return "codex";
  }
  return null;
}

function recordModelOptionsInState(
  state: ModelOptionMemoryState,
  instanceId: string,
  model: string,
  options: ReadonlyArray<ProviderOptionSelection>,
  driver?: string | null,
): ModelOptionMemoryState {
  if (options.length === 0) {
    return state;
  }
  const next: Record<string, Readonly<Record<string, ReadonlyArray<ProviderOptionSelection>>>> = {
    ...state,
    [instanceId]: {
      ...state[instanceId],
      [model]: options,
    },
  };
  if (driver) {
    const sharedKey = driverMemoryKey(driver);
    next[sharedKey] = {
      ...state[sharedKey],
      [model]: options,
    };
  }
  return next;
}

function lookupModelOptionsInState(
  state: ModelOptionMemoryState,
  instanceId: string,
  model: string,
  driver?: string | null,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (driver === "codex") {
    return state[driverMemoryKey("codex")]?.[model] ?? state[instanceId]?.[model];
  }
  return (
    state[instanceId]?.[model] ?? (driver ? state[driverMemoryKey(driver)]?.[model] : undefined)
  );
}

export function rememberModelOptions(
  instanceId: string,
  model: string,
  options: ReadonlyArray<ProviderOptionSelection>,
  driver?: string | null,
): void {
  if (options.length === 0) {
    return;
  }
  const resolvedInstance = String(instanceId);
  const resolvedDriver = resolveDriverForInstance(resolvedInstance, driver);
  if (resolvedDriver) {
    rememberedDriverByInstance.set(resolvedInstance, resolvedDriver);
  }
  const current = appAtomRegistry.get(modelOptionMemoryAtom);
  const next = recordModelOptionsInState(current, resolvedInstance, model, options, resolvedDriver);
  if (next !== current) {
    appAtomRegistry.set(modelOptionMemoryAtom, next);
    schedulePersistComposerState();
  }
}

function rememberedModelOptions(
  instanceId: string,
  model: string,
  driver?: string | null,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const resolvedInstance = String(instanceId);
  const resolvedDriver = resolveDriverForInstance(resolvedInstance, driver);
  return lookupModelOptionsInState(
    appAtomRegistry.get(modelOptionMemoryAtom),
    resolvedInstance,
    model,
    resolvedDriver,
  );
}

export function withRememberedModelOptions<
  T extends {
    readonly instanceId: string;
    readonly model: string;
    readonly options?: ReadonlyArray<ProviderOptionSelection>;
  },
>(selection: T, driver?: string | null): T {
  const remembered = rememberedModelOptions(selection.instanceId, selection.model, driver);
  if (
    remembered === undefined ||
    JSON.stringify(remembered) === JSON.stringify(selection.options ?? [])
  ) {
    return selection;
  }
  return { ...selection, options: remembered };
}
