import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { AppText } from "../components/ui/AppText";
import { useBarOverlap } from "../components/ui/useBarInset";
import { useTabScreenActive } from "../lib/useTabScreenActive";
import { ToolHost } from "../features/layout/workspace/ToolHost";
import { WorkspacePageBar } from "../features/layout/workspace/WorkspacePageBar";
import { useWorkspaceTabs } from "../features/layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { usePreparedConnection } from "../state/session";
import { resolveMobileCustomApiConnection } from "./customApiClient";
import { fetchCustomApi, type CustomServerConnection } from "./customHttp";

const actions = new Set([
  "status",
  "codes",
  "history",
  "warm",
  "guard",
  "note",
  "config",
  "add",
  "remove",
  "export",
  "import",
]);

async function request(
  connection: CustomServerConnection,
  operation: string,
  body: unknown,
  signal: AbortSignal,
) {
  const response = await fetchCustomApi({
    connection,
    pathname: "/api/custom/ai-guard/" + operation,
    method: "POST",
    includeJsonContentType: true,
    body: JSON.stringify(body ?? {}),
    signal,
    timeoutMs: operation === "warm" ? 300000 : operation === "guard" ? 95000 : 18000,
  });
  if (!response.ok) throw new Error(response.status === 403 ? "permission" : "unavailable");
  return response.json() as Promise<unknown>;
}

export function AiGuardTool() {
  const gt = useGT();
  const active = useTabScreenActive();
  const [attempt, setAttempt] = useState(0);
  const title = gt("Guard", { $context: "AI account guard navigation tab" });
  return (
    <ToolHost title={title}>
      {(host) => (
        <>
          <WorkspacePageBar
            title={title}
            subtitle={host.label}
            menus={
              host.environments.length > 1
                ? [
                    {
                      title: host.label,
                      icon: "desktopcomputer",
                      items: host.environments.map((item) => ({
                        id: item.environmentId,
                        title: item.label,
                        selected: item.environmentId === host.environmentId,
                        disabled: !item.connected,
                        onPress: () => host.select(item.environmentId),
                      })),
                    },
                  ]
                : []
            }
          />
          {active ? (
            <GuardClient
              key={attempt}
              retry={() => setAttempt((n) => n + 1)}
              environmentId={host.environmentId}
            />
          ) : null}
        </>
      )}
    </ToolHost>
  );
}

function GuardClient({
  environmentId,
  retry,
}: {
  environmentId: EnvironmentId;
  retry: () => void;
}) {
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const { themeAppearance } = useAppearancePreferences();
  const top = useBarOverlap();
  const bottom = useWorkspaceTabs()?.bottomClearance ?? 0;
  const web = useRef<WebView<object>>(null);
  const active = useRef<AbortController | null>(null);
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");

  const gt = useGT();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind the isolated page and requests to the selected computer's paired session.
  useEffect(() => {
    const abort = new AbortController();
    active.current = abort;
    const connection = resolveMobileCustomApiConnection(prepared);
    if (connection) {
      void request(connection, "mobile", {}, abort.signal)
        .then((res) => {
          if (abort.signal.aborted) return;
          if (typeof res === "object" && res && "html" in res && typeof res.html === "string") {
            setError("");
            setHtml(res.html);
          } else setError("unavailable");
        })
        .catch((reason: unknown) => {
          if (!abort.signal.aborted)
            setError(reason instanceof Error ? reason.message : "unavailable");
        });
    }
    return () => abort.abort();
  }, [prepared]);

  async function onMessage(event: WebViewMessageEvent) {
    const signal = active.current?.signal;
    if (!signal || signal.aborted) return;
    let message: unknown;
    try {
      message = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (
      !message ||
      typeof message !== "object" ||
      !("id" in message) ||
      typeof message.id !== "string" ||
      !("operation" in message) ||
      typeof message.operation !== "string"
    )
      return;
    const { id, operation } = message;
    const body = "body" in message ? message.body : null;
    const reply = (value: unknown) => {
      if (signal.aborted) return;
      web.current?.injectJavaScript(
        "window.guardReply(" + JSON.stringify({ id, ...Object(value) }) + ");true;",
      );
    };
    try {
      if (operation === "copy" && typeof body === "string" && /^(?:\d{6}|\d{8})$/.test(body)) {
        await Clipboard.setStringAsync(body);
        reply({ result: true });
        return;
      }
      const connection = resolveMobileCustomApiConnection(prepared);
      if (!connection || !actions.has(operation)) return;
      reply({ result: await request(connection, operation, body, signal) });
    } catch {
      reply({ error: gt("Check the connection to your computer and try again.") });
    }
  }

  return (
    <View className="flex-1 bg-screen" style={{ paddingTop: top, paddingBottom: bottom }}>
      {prepared && html && !error ? (
        <WebView<object>
          ref={web}
          incognito
          source={{
            html: html.replace(
              'data-appearance="auto"',
              'data-appearance="' + themeAppearance + '"',
            ),
          }}
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={(r) =>
            r.url === "about:blank" || r.url.startsWith("data:text/html")
          }
          allowFileAccess={false}
          allowUniversalAccessFromFileURLs={false}
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows={false}
          domStorageEnabled={false}
          onMessage={(event) => void onMessage(event)}
          onError={() => setError("unavailable")}
          onContentProcessDidTerminate={() => setError("unavailable")}
        />
      ) : (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          <AppText className="text-center text-foreground-muted">
            {!error
              ? prepared
                ? gt("Connecting…")
                : gt("Select a connected environment.")
              : error === "permission"
                ? gt("This connection cannot manage AI Guard.")
                : gt("Open Magpie and enable AI Guard on the selected computer.")}
          </AppText>
          {error ? (
            <Pressable onPress={retry} accessibilityRole="button" hitSlop={10}>
              <AppText className="text-primary">{gt("Retry")}</AppText>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}
