import { ALL_ASSISTANT_PRESETS } from "./assistantProfiles";
import Storage from "expo-sqlite/kv-store";
import * as Schema from "effect/Schema";
import { type EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const LocalProfile = Schema.Struct({
  avatar: Schema.Literals(ALL_ASSISTANT_PRESETS),
  acceptsTasks: Schema.Boolean,
});
type LocalProfile = typeof LocalProfile.Type;
const decodeProfile = Schema.decodeUnknownSync(Schema.fromJsonString(LocalProfile));
const profiles = new Map<string, LocalProfile | null>();
function profileKey(environmentId: EnvironmentId, assistantId: string) {
  return JSON.stringify(["glimmer.assistant.appearance", environmentId, assistantId]);
}
export function localAssistantProfile(environmentId: EnvironmentId, assistantId: string) {
  const key = profileKey(environmentId, assistantId);
  if (!profiles.has(key)) {
    const raw = Storage.getItemSync(key);
    profiles.set(key, raw ? decodeProfile(raw) : null);
  }
  return profiles.get(key);
}
export function saveLocalAssistantProfile(
  environmentId: EnvironmentId,
  assistantId: string,
  profile: LocalProfile,
) {
  const key = profileKey(environmentId, assistantId);
  Storage.setItemSync(key, JSON.stringify(profile));
  profiles.set(key, profile);
  for (const listener of listeners) listener();
}
export function useLocalAssistantAvatar(
  environmentId: EnvironmentId | undefined,
  assistantId: string | undefined,
) {
  return useSyncExternalStore(subscribe, () =>
    environmentId && assistantId
      ? localAssistantProfile(environmentId, assistantId)?.avatar
      : undefined,
  );
}
