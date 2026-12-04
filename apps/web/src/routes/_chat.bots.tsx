import { createFileRoute } from "@tanstack/react-router";
import { AssistantHubPage } from "../custom/AssistantHubPage";

type AssistantSearch = {
  host?: string | undefined;
  assistant?: string | undefined;
  conversation?: string | undefined;
  assistantOnly?: boolean | undefined;
  delegated?: boolean | undefined;
  create?: boolean | undefined;
};

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (search: Record<string, unknown>): AssistantSearch => ({
    host: typeof search.host === "string" ? search.host : undefined,
    assistant: typeof search.assistant === "string" ? search.assistant : undefined,
    conversation: typeof search.conversation === "string" ? search.conversation : undefined,
    assistantOnly: search.assistantOnly === true ? true : undefined,
    delegated: search.delegated === true ? true : undefined,
    create: search.create === true ? true : undefined,
  }),
  component: AssistantHubPage,
});
