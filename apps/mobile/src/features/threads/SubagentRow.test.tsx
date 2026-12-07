import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type ServerConfig,
} from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    serverConfig: null as ServerConfig | null,
  },
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: ({ provider, iconUrl }: { provider?: string | null; iconUrl?: string | null }) => (
    <span data-provider-icon={provider ?? ""} data-icon-url={iconUrl ?? ""} />
  ),
  ProviderInstanceIcon: ({
    provider,
    iconUrl,
    displayName,
  }: {
    provider?: string | null;
    iconUrl?: string | null;
    displayName?: string | null;
  }) => (
    <span
      data-provider-instance-icon={provider ?? ""}
      data-icon-url={iconUrl ?? ""}
      data-display-name={displayName ?? ""}
    />
  ),
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => mocks.serverConfig,
  useProject: () => null,
  useThreadShell: () => null,
}));

vi.mock("./SubagentStatusDot", () => ({
  SUBAGENT_TONE_TEXT_CLASS: {
    running: "text-foreground",
    waiting: "text-warning-foreground",
    completed: "text-foreground-muted",
    failed: "text-danger-foreground",
    stopped: "text-foreground-muted",
  },
  SubagentStatusDot: () => <span data-status-dot="true" />,
}));

import { SubagentRow, formatSubagentMetadataLine } from "./SubagentRow";

describe("SubagentRow", () => {
  it("deduplicates repeated provider prefixes in metadata lines while preserving distinct providers", () => {
    expect(
      formatSubagentMetadataLine({
        providerName: "Claude",
        modelLabel: "Claude Opus 4.6",
        effort: "High",
      }),
    ).toBe("Claude · Opus 4.6 · High");

    expect(
      formatSubagentMetadataLine({
        providerName: "Antigravity",
        modelLabel: "Claude Opus 4.6",
        effort: "High",
      }),
    ).toBe("Antigravity · Claude Opus 4.6 · High");

    expect(
      formatSubagentMetadataLine({
        providerName: "Devin",
        modelLabel: "Devin",
        effort: null,
      }),
    ).toBe("Devin");
  });

  it("passes resolved iconUrl and renders deduplicated provider/model copy", () => {
    mocks.serverConfig = {
      providers: [
        {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          driver: ProviderDriverKind.make("claudeAgent"),
          displayName: "Claude",
          iconUrl: "https://cdn.example.com/claude.svg",
          enabled: true,
          models: [
            {
              slug: "claude-opus-4-6",
              name: "Claude Opus 4.6",
              capabilities: {
                optionDescriptors: [
                  {
                    id: "reasoningEffort",
                    label: "Effort",
                    type: "select",
                    role: "reasoning",
                    options: [{ id: "high", label: "High" }],
                  },
                ],
              },
            },
          ],
        },
      ],
      settings: { providerInstances: {} },
    } as unknown as ServerConfig;

    try {
      const markup = renderToStaticMarkup(
        <SubagentRow
          environmentId={EnvironmentId.make("env-1")}
          elapsed={<span>12s</span>}
          subagent={{
            threadId: ThreadId.make("thread-parent"),
            childThreadId: ThreadId.make("thread-child"),
            driver: ProviderDriverKind.make("claudeAgent"),
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-opus-4-6",
            modelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "claude-opus-4-6",
              options: [{ id: "reasoningEffort", value: "high" }],
            },
            title: "Audit theme",
            prompt: "Audit mobile theme",
            status: "running",
            progress: undefined,
            result: null,
            remoteChild: undefined,
          }}
        />,
      );

      expect(markup).toContain('data-provider-icon="claudeAgent"');
      expect(markup).toContain('data-icon-url="https://cdn.example.com/claude.svg"');
      expect(markup).toContain("Claude · Opus 4.6 · High");
      expect(markup).not.toContain("Claude · Claude Opus 4.6");
    } finally {
      mocks.serverConfig = null;
    }
  });
});
