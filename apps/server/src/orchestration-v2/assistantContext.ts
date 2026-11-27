import type { AssistantProfile, OrchestrationV2AppThread } from "@t3tools/contracts";

export function buildAssistantContext(
  assistant: { readonly name: string; readonly profile: AssistantProfile },
  threads: ReadonlyArray<OrchestrationV2AppThread>,
): string {
  const identity = JSON.stringify({
    name: assistant.name,
    role: assistant.profile.role,
    instructions: assistant.profile.instructions,
    references: assistant.profile.references || undefined,
    rules: assistant.profile.rules || undefined,
  });
  const profile = `Use this user-configured assistant profile for this request: ${identity}`;
  if (assistant.profile.kind !== "butler") return profile;

  const specialists = threads.flatMap((thread) =>
    thread.assistantProfile?.kind === "assistant"
      ? [
          {
            name: thread.title,
            role: thread.assistantProfile.role,
            instructions: thread.assistantProfile.instructions,
            references: thread.assistantProfile.references || undefined,
            rules: thread.assistantProfile.rules || undefined,
            target: {
              providerInstanceId: thread.modelSelection.instanceId,
              model: thread.modelSelection.model,
              ...(thread.modelSelection.options === undefined
                ? {}
                : { options: thread.modelSelection.options }),
            },
          },
        ]
      : [],
  );
  if (specialists.length === 0) return profile;

  return [
    profile,
    "When the user asks you to hand off work, use delegate_task with the requested specialist's target. Include that specialist's name, role, instructions, references and rules in the task and use their name in its title. Report actual results from the resulting task.",
    `Specialists available in this environment: ${JSON.stringify(specialists)}`,
  ].join("\n\n");
}
