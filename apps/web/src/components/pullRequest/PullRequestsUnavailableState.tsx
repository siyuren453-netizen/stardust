import {
  PullRequestUnavailableError,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useOpenLink } from "~/browser/useOpenLink";
import { sourceControlHostSettingsSearchId } from "~/components/settings/settingsSearch";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { PullRequestGlyph } from "./pullRequestIcons";

const isUnavailable = Schema.is(PullRequestUnavailableError);

export function PullRequestsUnavailableState({
  title,
  error,
  request,
  environmentLabel,
  showingCached = false,
  onRetry,
  refreshing = false,
  host,
}: {
  title?: string;
  error: string;
  request?: { readonly environmentId: EnvironmentId; readonly failure: unknown };
  environmentLabel?: string;
  showingCached?: boolean;
  onRetry?: () => void;
  refreshing?: boolean;
  host?: {
    readonly url: string;
    readonly openLabel: string;
    readonly threadRef: ScopedThreadRef | null;
  };
}) {
  const gt = useGT();
  const openLink = useOpenLink(host?.threadRef);
  const navigate = useNavigate();
  const needsSignIn =
    isUnavailable(request?.failure) &&
    request.failure.provider === "github" &&
    request.failure.reason === "cli-unauthenticated";
  const message = needsSignIn
    ? gt(
        "You are not signed in to GitHub on the computer hosting this project. Open settings to sign in, then retry.",
      )
    : error;
  const description = environmentLabel ? `${environmentLabel}: ${message}` : message;
  const settingsButton = needsSignIn ? (
    <Button
      size={showingCached ? "xs" : "sm"}
      variant="outline"
      onClick={() =>
        void navigate({
          to: "/settings/source-control",
          search: { machine: request.environmentId },
          hash: sourceControlHostSettingsSearchId("github"),
        })
      }
    >
      {gt("Open settings")}
    </Button>
  ) : null;
  if (showingCached) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs">
        <span>{gt("{error} Showing the last pull requests loaded.", { error: description })}</span>
        {settingsButton}
        <Button size="xs" variant="outline" onClick={onRetry}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }
  return (
    <Empty className="scrollbar-gutter-both min-h-0 justify-center-safe overflow-y-auto [&>*]:shrink-0">
      <EmptyMedia variant="icon">
        <PullRequestGlyph.pullRequest />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{title ?? gt("Could not load pull requests")}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {settingsButton || onRetry || host ? (
        <div className="flex flex-wrap justify-center gap-2">
          {settingsButton}
          {onRetry ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onRetry}
              disabled={refreshing}
              aria-busy={refreshing}
            >
              <RefreshIcon size="sm" refreshing={refreshing} />
              <T>Retry</T>
            </Button>
          ) : null}
          {host ? (
            <Button
              size="sm"
              variant="outline"
              render={<a href={host.url} target="_blank" rel="noopener noreferrer" />}
              onClick={(event) => {
                event.preventDefault();
                void openLink(host.url, { event }).catch(console.error);
              }}
            >
              <ExternalLinkIcon aria-hidden className="size-3.5" />
              {host.openLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Empty>
  );
}
