import { promptLinkAppPath } from "@t3tools/shared/promptLinks";
import { useLocation } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { lazy, Suspense, useState, type ReactNode } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { isHostedStaticApp } from "~/hostedPairing";
import { useEnvironments } from "~/state/environments";

const OPENER_STORAGE_KEY = "t3code:prompt-link-opener";
const Opener = Schema.NullOr(Schema.Literals(["app", "browser"]));

const LazyHostedPromptLinkLanding = lazy(() =>
  import("./HostedPromptLinkLanding").then((module) => ({
    default: module.HostedPromptLinkLanding,
  })),
);

export function useHostedPromptLinkLanding(enabled: boolean): ReactNode | null {
  const href = useLocation({ select: (location) => location.href });
  const { environments, isReady } = useEnvironments();
  const [opener, setOpener] = useLocalStorage(OPENER_STORAGE_KEY, null, Opener);
  const [continuedHref, setContinuedHref] = useState<string | null>(null);
  const appPath =
    enabled && isHostedStaticApp()
      ? promptLinkAppPath(new URL(href, window.location.origin).href, window.location.origin)
      : null;
  if (appPath === null || continuedHref === href) return null;
  const canContinue = isReady && environments.length > 0;
  if (opener === "browser") {
    if (canContinue) return null;
    if (!isReady) return <></>;
  }
  return (
    <Suspense fallback={null}>
      <LazyHostedPromptLinkLanding
        appPath={appPath}
        canContinue={canContinue}
        openInAppRemembered={opener === "app"}
        onChoose={(choice, remember) => {
          if (remember) setOpener(choice);
          if (choice === "browser") setContinuedHref(href);
        }}
      />
    </Suspense>
  );
}
