import { PHONE_LOCAL_ENV_ID, type PhoneControlDiagnostics } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../nativePlatform", () => ({
  getNativePlatformOS: () => "android",
}));

import { phoneControlText } from "../phoneControl/phoneControlCopy";
import {
  __resetPhoneControlSettingsForTests,
  getPhoneControlSettings,
  updatePhoneControlSettings,
} from "../phoneControl/phoneControlSettings";
import {
  __resetPhoneLocalDbForTests,
  __setSecureStoreOverrideForTests,
  listLocalProviders,
  readLocalProviderApiKeyStrict,
  upsertLocalProvider,
} from "./phoneLocalDb";
import {
  DEFAULT_EMPTY_PROVIDER_EDITOR,
  PHONE_LOCAL_QUICK_PRESETS,
  applyPcProviderToEditor,
  applyQuickPresetToEditor,
  createPhoneControlDiagnosticsStore,
  extractImportablePcProviders,
  isValidHttpBaseUrl,
  preparePhoneLocalChatReady,
  runProviderConnectionTest,
  summarizeLocalModelReadiness,
  updateProviderEditorBaseUrl,
  updateProviderEditorProtocol,
  validateAndNormalizeProviderBaseUrl,
  verifyAndSaveLocalProvider,
} from "./phoneLocalQuickSetup";

afterEach(() => {
  __resetPhoneLocalDbForTests();
  __resetPhoneControlSettingsForTests();
});

const tZh = (
  key: Parameters<typeof phoneControlText>[0],
  values?: Readonly<Record<string, unknown>>,
) => phoneControlText(key, values, "zh-CN");

describe("PHONE_LOCAL_QUICK_PRESETS", () => {
  it("exposes all 6 one-tap presets with expected protocols, endpoints, starter models, and copy", () => {
    expect(PHONE_LOCAL_QUICK_PRESETS).toHaveLength(6);

    const byId = new Map(PHONE_LOCAL_QUICK_PRESETS.map((preset) => [preset.id, preset]));

    expect(byId.get("openai")).toMatchObject({
      name: "OpenAI",
      protocol: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      models: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"],
      requiresApiKey: true,
    });
    expect(byId.get("claude")).toMatchObject({
      name: "Claude",
      protocol: "anthropic-compatible",
      baseUrl: "https://api.anthropic.com",
      models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
      requiresApiKey: true,
    });
    expect(byId.get("gemini")).toMatchObject({
      name: "Gemini",
      protocol: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com",
      models: ["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen"],
      requiresApiKey: true,
    });
    expect(byId.get("deepseek")).toMatchObject({
      name: "DeepSeek",
      protocol: "openai-compatible",
      baseUrl: "https://api.deepseek.com/v1",
      models: ["deepseek-v4-pro", "deepseek-v4.1-flash"],
      requiresApiKey: true,
    });
    expect(byId.get("ollama")).toMatchObject({
      name: "Ollama",
      protocol: "ollama",
      baseUrl: "http://127.0.0.1:11434",
      models: [],
      requiresApiKey: false,
    });
    expect(byId.get("custom-relay")).toMatchObject({
      name: "",
      copyKey: "Custom Relay",
      protocol: "openai-compatible",
      baseUrl: "https://",
      models: [],
      requiresApiKey: true,
    });
    expect(phoneControlText("Custom Relay", undefined, "zh-CN")).toBe("自定义中转");
    expect(phoneControlText("Custom Relay", undefined, "en")).toBe("Custom Relay");
  });
});

describe("validateAndNormalizeProviderBaseUrl", () => {
  it("rejects embedded credentials, query strings, fragments, and non-http schemes, and collapses duplicate /v1/v1", () => {
    expect(
      validateAndNormalizeProviderBaseUrl(
        "openai-compatible",
        "https://user:pass@api.openai.com/v1",
      ),
    ).toEqual({
      ok: false,
      errorKey: "Base URL cannot include embedded username or password.",
    });

    expect(
      validateAndNormalizeProviderBaseUrl(
        "openai-compatible",
        "https://api.openai.com/v1?api_key=leak",
      ),
    ).toEqual({
      ok: false,
      errorKey: "Base URL cannot include query parameters (?...).",
    });

    expect(
      validateAndNormalizeProviderBaseUrl("openai-compatible", "https://api.openai.com/v1#section"),
    ).toEqual({
      ok: false,
      errorKey: "Base URL cannot include URL fragments (#...).",
    });

    expect(
      validateAndNormalizeProviderBaseUrl("openai-compatible", "ftp://example.com/v1"),
    ).toEqual({
      ok: false,
      errorKey: "Enter a full http:// or https:// Base URL first.",
    });

    expect(
      validateAndNormalizeProviderBaseUrl(
        "openai-compatible",
        "https://relay.example.com/v1/v1/chat/completions/",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://relay.example.com/v1",
    });

    expect(
      validateAndNormalizeProviderBaseUrl(
        "anthropic-compatible",
        "https://claude.example.com/v1/v1/messages",
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://claude.example.com/v1",
    });

    expect(isValidHttpBaseUrl("https://api.openai.com/v1")).toBe(true);
    expect(isValidHttpBaseUrl("http://127.0.0.1:11434")).toBe(true);
    expect(isValidHttpBaseUrl("https://")).toBe(false);
    expect(isValidHttpBaseUrl("https://api.openai.com/v1?x=1")).toBe(false);
  });
});

describe("cross-origin API key clearing", () => {
  it("clears typed apiKey when switching presets, importing a PC provider, changing origin, or switching protocol", () => {
    const withTypedKey = {
      ...DEFAULT_EMPTY_PROVIDER_EDITOR,
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-openai-live-secret",
    };

    const deepseekPreset = PHONE_LOCAL_QUICK_PRESETS.find((item) => item.id === "deepseek")!;
    const afterPreset = applyQuickPresetToEditor(withTypedKey, deepseekPreset);
    expect(afterPreset.clearedApiKey).toBe(true);
    expect(afterPreset.editor.apiKey).toBe("");
    expect(afterPreset.editor.baseUrl).toBe("https://api.deepseek.com/v1");

    const afterPcImport = applyPcProviderToEditor(withTypedKey, {
      id: "pc-1:bb_codex",
      sourceLabel: "思宇的电脑",
      name: "BB codex",
      protocol: "openai-compatible",
      baseUrl: "https://sub2api.bb.test/v1",
      models: ["gpt-6.2-sol"],
      compatibilityNote: "Responses note",
    });
    expect(afterPcImport.clearedApiKey).toBe(true);
    expect(afterPcImport.editor.apiKey).toBe("");
    expect(afterPcImport.editor.compatibilityNote).toBe("Responses note");

    const sameOriginEdit = updateProviderEditorBaseUrl(
      withTypedKey,
      "https://api.openai.com/v1/beta",
    );
    expect(sameOriginEdit.clearedApiKey).toBe(false);
    expect(sameOriginEdit.editor.apiKey).toBe("sk-openai-live-secret");

    const crossOriginEdit = updateProviderEditorBaseUrl(
      withTypedKey,
      "https://attacker.example.com/v1",
    );
    expect(crossOriginEdit.clearedApiKey).toBe(true);
    expect(crossOriginEdit.editor.apiKey).toBe("");

    const protocolSwitch = updateProviderEditorProtocol(withTypedKey, "anthropic-compatible");
    expect(protocolSwitch.clearedApiKey).toBe(true);
    expect(protocolSwitch.editor.apiKey).toBe("");
    expect(protocolSwitch.editor.baseUrl).toBe("https://api.anthropic.com");
  });
});

describe("extractImportablePcProviders", () => {
  it("extracts BB codex (with Responses compatibilityNote), BB Claude, and customApi without reading secrets", () => {
    const extracted = extractImportablePcProviders(
      [
        {
          environmentId: "pc-win-1",
          label: "思宇的电脑",
          connected: true,
          providerInstances: {
            bb_codex: {
              driver: "codex",
              displayName: "BB codex",
              config: {
                customApiBaseUrl: "https://sub2api.bb.test/v1/responses",
                customApiKey: "sk-secret-must-never-leak",
                customModels: [
                  { slug: "gpt-6.2-sol", name: "GPT 6.2 Sol" },
                  { slug: "gpt-6.2-astra", name: "GPT 6.2 Astra" },
                  "gpt-6.2-sol",
                ],
              },
            },
            chat_codex: {
              driver: "codex",
              displayName: "Chat Codex",
              config: {
                customApiBaseUrl: "https://chat-codex.bb.test/v1",
                customApiWireApi: "chat",
                customModels: ["gpt-6.2-sol"],
              },
            },
            bb_claude: {
              driver: "claudeAgent",
              displayName: "BB Claude",
              config: {
                customApiBaseUrl: "https://claude.bb.test/",
                customApiKey: "sk-ant-secret-must-never-leak",
                customModels: ["claude-opus-5-5", "claude-sonnet-5-5"],
              },
            },
            my_relay: {
              driver: "customApi",
              displayName: "公司中转",
              config: {
                protocol: "openai-compatible",
                baseUrl: "https://relay.example.com/v1/v1/chat/completions",
                apiKey: "sk-relay-secret",
                models: ["deepseek-v4-pro", { slug: "qwen-3-max", name: "Qwen 3 Max" }],
              },
            },
            local_ollama: {
              driver: "customApi",
              displayName: "桌面 Ollama",
              config: {
                protocol: "ollama",
                baseUrl: "http://192.168.1.8:11434/api/chat",
                customModels: ["qwen3:8b"],
              },
            },
          },
        },
      ],
      "zh-CN",
    );

    expect(extracted).toEqual([
      {
        id: "pc-win-1:bb_codex",
        sourceLabel: "思宇的电脑",
        name: "BB codex",
        protocol: "openai-compatible",
        baseUrl: "https://sub2api.bb.test/v1",
        models: ["gpt-6.2-sol", "gpt-6.2-astra"],
        compatibilityNote:
          "该电脑通道使用 Responses 接口，手机直连将通过 OpenAI 兼容聊天接口访问，请确认接口支持 /chat/completions。",
      },
      {
        id: "pc-win-1:chat_codex",
        sourceLabel: "思宇的电脑",
        name: "Chat Codex",
        protocol: "openai-compatible",
        baseUrl: "https://chat-codex.bb.test/v1",
        models: ["gpt-6.2-sol"],
      },
      {
        id: "pc-win-1:bb_claude",
        sourceLabel: "思宇的电脑",
        name: "BB Claude",
        protocol: "anthropic-compatible",
        baseUrl: "https://claude.bb.test",
        models: ["claude-opus-5-5", "claude-sonnet-5-5"],
      },
      {
        id: "pc-win-1:my_relay",
        sourceLabel: "思宇的电脑",
        name: "公司中转",
        protocol: "openai-compatible",
        baseUrl: "https://relay.example.com/v1",
        models: ["deepseek-v4-pro", "qwen-3-max"],
      },
      {
        id: "pc-win-1:local_ollama",
        sourceLabel: "思宇的电脑",
        name: "桌面 Ollama",
        protocol: "ollama",
        baseUrl: "http://192.168.1.8:11434",
        models: ["qwen3:8b"],
      },
    ]);

    for (const item of extracted) {
      expect(JSON.stringify(item)).not.toContain("sk-");
    }

    const extractedEn = extractImportablePcProviders(
      [
        {
          environmentId: "pc-en",
          label: "Desktop",
          providerInstances: {
            codex_default: {
              driver: "codex",
              displayName: "Codex",
              config: { customApiBaseUrl: "https://codex.example.com/v1" },
            },
          },
        },
      ],
      "en",
    );
    expect(extractedEn[0]?.compatibilityNote).toContain("/chat/completions");
  });

  it("skips phone-local, disconnected environments, invalid/credentialed URLs, and deduplicates", () => {
    const extracted = extractImportablePcProviders([
      {
        environmentId: PHONE_LOCAL_ENV_ID,
        label: "手机本机",
        providerInstances: {
          local_1: {
            driver: "customApi",
            displayName: "Local",
            config: {
              protocol: "openai-compatible",
              baseUrl: "https://local-should-skip.test/v1",
              models: ["m1"],
            },
          },
        },
      },
      {
        environmentId: "pc-offline",
        label: "离线电脑",
        connected: false,
        providerInstances: {
          offline_api: {
            driver: "customApi",
            displayName: "Offline",
            config: {
              protocol: "openai-compatible",
              baseUrl: "https://offline.test/v1",
              models: ["m1"],
            },
          },
        },
      },
      {
        environmentId: "pc-1",
        label: "电脑 A",
        providerInstances: {
          with_creds: {
            driver: "customApi",
            displayName: "Creds",
            config: {
              protocol: "openai-compatible",
              baseUrl: "https://user:secret@relay.example.com/v1",
            },
          },
          with_query: {
            driver: "customApi",
            displayName: "Query",
            config: {
              protocol: "openai-compatible",
              baseUrl: "https://relay.example.com/v1?foo=bar",
            },
          },
          shared_relay_1: {
            driver: "customApi",
            displayName: "Team Relay",
            config: {
              protocol: "openai-compatible",
              baseUrl: "https://Relay.Example.com/v1/v1/",
              models: ["gpt-6.2-sol"],
            },
          },
        },
      },
      {
        environmentId: "pc-2",
        label: "电脑 B",
        providerInstances: {
          shared_relay_2: {
            driver: "codex",
            displayName: "team relay",
            config: {
              customApiBaseUrl: "https://relay.example.com/v1/responses",
              customModels: ["gpt-6.2-sol"],
            },
          },
        },
      },
    ]);

    expect(extracted).toEqual([
      {
        id: "pc-1:shared_relay_1",
        sourceLabel: "电脑 A",
        name: "Team Relay",
        protocol: "openai-compatible",
        baseUrl: "https://relay.example.com/v1",
        models: ["gpt-6.2-sol"],
      },
    ]);
  });
});

describe("summarizeLocalModelReadiness", () => {
  it("summarizes enabled providers and model counts", () => {
    expect(summarizeLocalModelReadiness([])).toEqual({
      ready: false,
      enabledProviderCount: 0,
      readyProviderCount: 0,
      modelCount: 0,
    });

    expect(
      summarizeLocalModelReadiness([
        { enabled: true, models: ["gpt-6.2-sol", "gpt-6.2-astra"] },
        { enabled: true, models: ["claude-sonnet-5-5"] },
        { enabled: false, models: ["ignored"] },
      ]),
    ).toEqual({
      ready: true,
      enabledProviderCount: 2,
      readyProviderCount: 2,
      modelCount: 3,
    });
  });
});

describe("createPhoneControlDiagnosticsStore", () => {
  it("auto-runs on mount, refreshes on foreground/settings change, and discards in-flight results after last unsubscribe", async () => {
    let appActiveListener: (() => void) | null = null;
    let settingsListener: (() => void) | null = null;
    const appActiveUnsub = vi.fn(() => {
      appActiveListener = null;
    });
    const settingsUnsub = vi.fn(() => {
      settingsListener = null;
    });
    let currentSettings = {
      iosWdaUrl: "http://127.0.0.1:8100",
      guardMode: "sensitive" as const,
      emergencyStopped: false,
    };

    const makeDiagnostics = (accessibilityEnabled: boolean): PhoneControlDiagnostics => ({
      platform: "android",
      ready: accessibilityEnabled,
      controlMode: accessibilityEnabled ? "android_accessibility" : "unavailable",
      capabilities: accessibilityEnabled ? ["ui_tree", "tap", "swipe"] : [],
      guardMode: currentSettings.guardMode,
      emergencyStopped: currentSettings.emergencyStopped,
      accessibilityEnabled,
      issues: [],
      guidance: [],
    });

    let resolveInFlight: ((value: PhoneControlDiagnostics) => void) | null = null;
    const inFlightPromise = new Promise<PhoneControlDiagnostics>((resolve) => {
      resolveInFlight = resolve;
    });

    const runDiagnostics = vi
      .fn<() => Promise<PhoneControlDiagnostics>>()
      .mockResolvedValueOnce(makeDiagnostics(false))
      .mockResolvedValueOnce(makeDiagnostics(true))
      .mockImplementationOnce(() => inFlightPromise);

    const store = createPhoneControlDiagnosticsStore({
      runDiagnostics,
      getSettings: () => currentSettings,
      subscribeSettings: (listener) => {
        settingsListener = listener;
        return settingsUnsub;
      },
      subscribeAppActive: (listener) => {
        appActiveListener = listener;
        return appActiveUnsub;
      },
    });

    const unsub = store.subscribe(() => undefined);

    await vi.waitFor(() => {
      expect(store.getSnapshot().checking).toBe(false);
      expect(store.getSnapshot().diagnostics?.accessibilityEnabled).toBe(false);
    });

    appActiveListener!();
    await vi.waitFor(() => {
      expect(store.getSnapshot().checking).toBe(false);
      expect(store.getSnapshot().diagnostics?.accessibilityEnabled).toBe(true);
    });

    // Trigger a third in-flight refresh, then unmount before it resolves.
    currentSettings = { ...currentSettings, iosWdaUrl: "http://192.168.1.9:8100" };
    settingsListener!();
    expect(store.getSnapshot().checking).toBe(true);

    unsub();
    expect(appActiveUnsub).toHaveBeenCalledTimes(1);
    expect(settingsUnsub).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().checking).toBe(false);

    // Late resolution from the cancelled in-flight request must NOT overwrite the snapshot.
    resolveInFlight!(makeDiagnostics(false));
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getSnapshot().diagnostics?.accessibilityEnabled).toBe(true);
    expect(store.getSnapshot().checking).toBe(false);
  });
});

describe("verifyAndSaveLocalProvider & strict keychain read", () => {
  it("auto-scans models for Ollama, normalizes /v1/v1, enables localRuntimeEnabled, and marks verified", async () => {
    updatePhoneControlSettings({ localRuntimeEnabled: false });
    const mockFetch: typeof globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }, { name: "llama3.3" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );

    const outcome = await verifyAndSaveLocalProvider(
      {
        ...DEFAULT_EMPTY_PROVIDER_EDITOR,
        name: "Ollama",
        protocol: "ollama",
        baseUrl: "http://127.0.0.1:11434/api/tags/",
        modelsText: "",
      },
      tZh,
      { fetchImpl: mockFetch },
    );

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.verified).toBe(true);
      expect(outcome.canChatImmediately).toBe(true);
      expect(outcome.record.baseUrl).toBe("http://127.0.0.1:11434");
      expect(outcome.record.models).toEqual(["llama3.3", "qwen3:8b"]);
      expect(outcome.banner.tone).toBe("ok");
      expect(outcome.banner.canChat).toBe(true);
    }
    expect(getPhoneControlSettings().localRuntimeEnabled).toBe(true);
    expect(await listLocalProviders()).toHaveLength(1);
  });

  it("refuses to save on 401/403 authentication errors, missing API key, or invalid URL", async () => {
    const missingKey = await verifyAndSaveLocalProvider(
      {
        ...DEFAULT_EMPTY_PROVIDER_EDITOR,
        name: "OpenAI",
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        modelsText: "gpt-6.2-sol",
      },
      tZh,
    );
    expect(missingKey.ok).toBe(false);
    expect(await listLocalProviders()).toHaveLength(0);

    const invalidUrl = await verifyAndSaveLocalProvider(
      {
        ...DEFAULT_EMPTY_PROVIDER_EDITOR,
        baseUrl: "https://user:pass@api.openai.com/v1",
        apiKey: "sk-test",
      },
      tZh,
    );
    expect(invalidUrl.ok).toBe(false);
    expect(await listLocalProviders()).toHaveLength(0);

    const unauthorizedFetch: typeof globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ error: "Incorrect API key" }), { status: 401 }),
    );
    const authFailed = await verifyAndSaveLocalProvider(
      {
        ...DEFAULT_EMPTY_PROVIDER_EDITOR,
        name: "OpenAI",
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com/v1/v1/",
        apiKey: "sk-wrong-key",
        modelsText: "gpt-6.2-sol",
      },
      tZh,
      { fetchImpl: unauthorizedFetch },
    );
    expect(authFailed.ok).toBe(false);
    expect(await listLocalProviders()).toHaveLength(0);
  });

  it("saves with verified=false and canChatImmediately=false on network/404 failure", async () => {
    const failingFetch: typeof globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ error: "not found" }), { status: 404 }),
    );
    const savedWithWarning = await verifyAndSaveLocalProvider(
      {
        ...DEFAULT_EMPTY_PROVIDER_EDITOR,
        name: "My Relay",
        protocol: "openai-compatible",
        baseUrl: "https://relay.example.com/v1/v1/",
        apiKey: "sk-test-key",
        modelsText: "gpt-6.2-sol",
      },
      tZh,
      { fetchImpl: failingFetch },
    );

    expect(savedWithWarning.ok).toBe(true);
    if (savedWithWarning.ok) {
      expect(savedWithWarning.verified).toBe(false);
      expect(savedWithWarning.canChatImmediately).toBe(false);
      expect(savedWithWarning.record.baseUrl).toBe("https://relay.example.com/v1");
      expect(savedWithWarning.banner.tone).toBe("warning");
      expect(savedWithWarning.banner.canChat).toBe(false);
    }
  });

  it("surfaces SecureStore read failures instead of silently falling back to null", async () => {
    const saved = await upsertLocalProvider({
      name: "Saved Relay",
      protocol: "openai-compatible",
      baseUrl: "https://relay.example.com/v1",
      models: ["gpt-6.2-sol"],
      enabled: true,
      apiKey: "sk-saved-secret",
    });

    __setSecureStoreOverrideForTests({
      getItemAsync: async () => {
        throw new Error("Keychain is locked");
      },
    });

    await expect(readLocalProviderApiKeyStrict(saved.id)).rejects.toThrow("Keychain is locked");

    const testNotice = await runProviderConnectionTest(
      {
        ...DEFAULT_EMPTY_PROVIDER_EDITOR,
        id: saved.id,
        name: saved.name,
        protocol: saved.protocol,
        baseUrl: saved.baseUrl,
        originalBaseUrl: saved.baseUrl,
        apiKeyOrigin: saved.apiKeyOrigin,
        hasExistingKey: true,
        apiKey: "",
      },
      tZh,
    );
    expect(testNotice.tone).toBe("error");
    expect(testNotice.text).toContain("Keychain is locked");
  });
});

describe("preparePhoneLocalChatReady", () => {
  it("enables localRuntimeEnabled and resolves once workspace registration signals ready", async () => {
    updatePhoneControlSettings({ localRuntimeEnabled: false });
    let ready = false;
    let notify: (() => void) | null = null;
    const unsub = vi.fn(() => {
      notify = null;
    });

    const promise = preparePhoneLocalChatReady({
      timeoutMs: 300,
      isReady: () => ready,
      subscribeReady: (listener) => {
        notify = listener;
        return unsub;
      },
    });

    await vi.waitFor(() => {
      expect(notify).not.toBeNull();
    });
    expect(getPhoneControlSettings().localRuntimeEnabled).toBe(true);

    ready = true;
    notify!();
    expect(await promise).toBe(true);
    expect(unsub).toHaveBeenCalledTimes(1);
  });
});
