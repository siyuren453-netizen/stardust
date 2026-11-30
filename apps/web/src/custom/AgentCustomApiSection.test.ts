import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { agentOfficialApiPatch, scanAgentCustomApi } from "./AgentCustomApiSection";
import { fetchWebCustomApi } from "./customHttpClient";

vi.mock("./customHttpClient", () => ({
  fetchWebCustomApi: vi.fn(),
  resolveWebCustomApiTarget: () => ({ connection: {} }),
}));

const environmentId = EnvironmentId.make("env-test");
const instanceId = ProviderInstanceId.make("test-agent");

describe("Agent third-party API settings", () => {
  it("restores official defaults without replacing other provider settings", () => {
    expect(agentOfficialApiPatch("claudeAgent")).toEqual({
      customApiBaseUrl: "",
      customApiKey: "",
      customApiAuthMode: "auth-token",
    });
    expect(agentOfficialApiPatch("codex")).toEqual({
      customApiBaseUrl: "",
      customApiKey: "",
      customApiWireApi: "responses",
    });
  });

  it.each([
    { driver: "claudeAgent", protocol: "anthropic-compatible", hasKey: true },
    { driver: "codex", protocol: "openai-compatible", hasKey: false },
  ] as const)(
    "scans the saved $driver instance without sending the plaintext key",
    async ({ driver, protocol, hasKey }) => {
      vi.mocked(fetchWebCustomApi).mockResolvedValueOnce(
        Response.json({ models: [{ slug: "my-model", name: "My Model" }] }),
      );
      const result = await scanAgentCustomApi({
        driver,
        environmentId,
        instanceId,
        baseUrl: "https://api.example.test/",
        hasKey,
        t: (key) => key,
      });
      expect(fetchWebCustomApi).toHaveBeenLastCalledWith(
        "/api/custom/scan-models",
        expect.objectContaining({ method: "POST" }),
      );
      expect(JSON.parse(String(vi.mocked(fetchWebCustomApi).mock.lastCall?.[1]?.body))).toEqual({
        protocol,
        baseUrl: "https://api.example.test",
        instanceId,
        ...(hasKey ? { apiKey: "\u2022\u2022\u2022\u2022\u2022\u2022" } : {}),
      });
      expect(result).toMatchObject({ ok: true, models: [{ slug: "my-model", name: "My Model" }] });
    },
  );
});
