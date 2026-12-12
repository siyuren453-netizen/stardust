import { ShieldCheckIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { isElectron } from "../env";
import { useTheme } from "../hooks/useTheme";
import { useCustomText } from "./i18n/customText";

export function isGuardHost() {
  return isElectron || ["localhost", "127.0.0.1"].includes(window.location.hostname);
}

function GuardFrame({ retry }: { retry: () => void }) {
  const t = useCustomText();
  const { resolvedTheme } = useTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<"waiting" | "ready" | "offline">("waiting");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Listen for the sandbox handshake and explicit copy requests while mounted.
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== "null") return;
      if (
        event.data?.method === "text.copy" &&
        event.data?.magpie === 1 &&
        typeof event.data.params?.text === "string" &&
        /^(?:\d{6}|\d{8})$/.test(event.data.params.text) &&
        document.activeElement === frame.current
      ) {
        const id = event.data.id;
        const reply = (error?: string) =>
          frame.current?.contentWindow?.postMessage({ magpie: 1, id, error }, "*");
        void navigator.clipboard.writeText(event.data.params.text).then(
          () => reply(),
          () => reply("copy"),
        );
      }
      if (event.data?.type === "ai-guard-ready") {
        clearTimeout(timer);
        setState("ready");
      }
    };
    const timer = setTimeout(() => setState("offline"), 7000);
    window.addEventListener("message", receive);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Forward the active color scheme without remounting a form.
  useEffect(() => {
    if (state === "ready")
      frame.current?.contentWindow?.postMessage(
        { magpie: 1, event: "theme", data: { dark: resolvedTheme === "dark" } },
        "*",
      );
  }, [state, resolvedTheme]);
  return (
    <div className="relative min-h-0 flex-1">
      {state !== "offline" ? (
        <iframe
          ref={frame}
          title={t("AI Guard")}
          src="http://127.0.0.1:3519/?client=glimmer"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          className="size-full border-0"
        />
      ) : null}
      {state !== "ready" ? (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground"
        >
          <ShieldCheckIcon className="size-7" />
          {state === "waiting" ? (
            t("Connecting to AI Guard…")
          ) : (
            <>
              <p>{t("Open Magpie on this computer and enable AI Guard.")}</p>
              <Button variant="outline" size="sm" onClick={retry}>
                {t("Reconnect guard")}
              </Button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function AiGuardPage() {
  const [attempt, setAttempt] = useState(0);
  const t = useCustomText();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="text-sm font-medium">{t("AI Guard")}</h1>
      </WorkspacePageHeader>
      {isGuardHost() ? (
        <GuardFrame key={attempt} retry={() => setAttempt((n) => n + 1)} />
      ) : (
        <p className="m-auto text-sm text-muted-foreground">
          {t("Open AI Guard in the Glimmer desktop or mobile app.")}
        </p>
      )}
    </SidebarInset>
  );
}
