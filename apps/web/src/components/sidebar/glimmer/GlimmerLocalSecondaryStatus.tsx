import { TriangleAlertIcon } from "lucide-react";
import { Spinner } from "~/components/ui/spinner";
import { useUiText } from "~/i18n/useUiText";
import { isDesktopLocalConnectionTarget } from "../../../connection/desktopLocal";
import { useDesktopLocalBootstraps } from "../../../connection/useDesktopLocalBootstraps";
import { useEnvironments } from "../../../state/environments";
import { Alert, AlertDescription, AlertTitle } from "../../ui/alert";
import { SidebarGroup } from "../../ui/sidebar";

export function LocalSecondaryStatus() {
  const uiText = useUiText();
  const { environments } = useEnvironments();
  // Poll desktop-local backends because the bridge has no change event.
  const secondaries = useDesktopLocalBootstraps();
  // Connected desktop-local environments keyed by their backend URL so we can
  // match a bootstrap (which only knows the URL) to its connection phase.
  const localEnvByUrl = (() => {
    const map = new Map<
      string,
      {
        phase: string;
        error: string | null;
      }
    >();
    for (const environment of environments) {
      if (
        isDesktopLocalConnectionTarget(environment.entry.target) &&
        environment.displayUrl !== null
      ) {
        map.set(environment.displayUrl, {
          phase: environment.connection.phase,
          error: environment.connection.error,
        });
      }
    }
    return map;
  })();
  const connecting: string[] = [];
  const failed: Array<{
    label: string;
    error: string | null;
  }> = [];
  for (const bootstrap of secondaries) {
    const env =
      bootstrap.httpBaseUrl !== null ? localEnvByUrl.get(bootstrap.httpBaseUrl) : undefined;
    if (env?.phase === "connected") {
      continue;
    }
    if (env?.phase === "error") {
      failed.push({ label: bootstrap.label, error: env.error });
      continue;
    }
    connecting.push(bootstrap.label);
  }
  if (connecting.length === 0 && failed.length === 0) {
    return null;
  }
  return (
    <SidebarGroup>
      {connecting.length > 0 ? (
        <Alert variant="sidebar">
          <Spinner />
          <AlertTitle>
            {uiText("Connecting")}
            {connecting.join(", ")}
          </AlertTitle>
        </Alert>
      ) : null}
      {failed.length > 0 ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>
            {uiText("Couldn't connect")}
            {failed.map((entry) => entry.label).join(", ")}
          </AlertTitle>
          <AlertDescription>
            {failed
              .map((entry) => entry.error)
              .filter(Boolean)
              .join("; ") || uiText("The backend didn't respond.")}
          </AlertDescription>
        </Alert>
      ) : null}
    </SidebarGroup>
  );
}
