import { issueTrackerKey, type HeldIssuePage } from "@t3tools/client-runtime/issue-list";
import type { EnvironmentId, IssueTrackerSummary } from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

type IssueProblem = {
  message: string;
  settings?: "github" | "tanstack-source" | "issue-trackers" | "source-control" | "connections";
};

// Listings carry the tracker's detail, not its error code. Keep unrecognized provider text intact.
export function describeIssueError(
  detail: string | null,
  resolve: MessageResolver = m,
): IssueProblem {
  const problem = (text: string, settings?: IssueProblem["settings"]): IssueProblem =>
    settings ? { message: resolve(text), settings } : { message: resolve(text) };
  if (!detail) return problem(msg("This tracker cannot be read right now."));
  const message = detail.replace(/^Issue operation listProjects failed: /, "");
  switch (message) {
    case "The project list could not be read.":
      return problem(msg("The server couldn't read your project list."));
    case "The project's issue tracker binding could not be read.":
      return problem(msg("The server couldn't read the project's issue source."));
    case "The authenticated token is missing required scope: orchestration:read.":
    case "This request needs the orchestration:read scope, which this client does not have.":
    case "This connection requires orchestration:read.":
    case resolve(msg("This connection requires {scope}.", { scope: "orchestration:read" })):
      return problem(
        msg("This connection can't read issues. Reconnect with read access."),
        "connections",
      );
    case "GitHub authentication is unavailable. Sign in and retry.":
      return problem(msg("Sign in to GitHub in settings, then retry to load issues."), "github");
    case "GitHub CLI is not installed.":
      return problem(
        msg("GitHub CLI is missing. Sign in to GitHub in settings or install gh on the server."),
        "github",
      );
    case "Linear is not connected on this server.":
      return problem(msg("Connect Linear in settings to load issues."), "issue-trackers");
    case "Linear rejected the API key.":
      return problem(msg("Linear rejected the API key. Check it in settings."), "issue-trackers");
    case "The stored credential could not be read.":
    case "This tracker has no working credentials.":
      return problem(
        msg("The server can't use the saved login. Check the account in settings."),
        "issue-trackers",
      );
    case "GitLab CLI (`glab`) is required but not available on PATH.":
    case "Azure CLI (`az`) with the Azure DevOps extension is required but not available on PATH.":
    case "Install Forgejo CLI (`fj` 0.6 or later) or Gitea CLI (`tea` 0.16 or later) and retry.":
    case "The tool this tracker is read through is not installed or set up.":
      return problem(
        msg("The server can't find the required tool. See settings for installation instructions."),
        "source-control",
      );
    case "GitLab CLI is not authenticated. Run `glab auth login` and retry.":
    case "Azure DevOps CLI is not authenticated. Run `az devops login` and retry.": {
      const command = message.startsWith("GitLab") ? "glab auth login" : "az devops login";
      return problem(
        msg("Sign in on the server with {command}, then retry.", { command }),
        "source-control",
      );
    }
    case "Multiple fj logins match this repository. Specify its full server URL.":
      return problem(
        msg("Several Forgejo logins match. Use the full server URL for this repository."),
        "source-control",
      );
    case "Issues cannot be browsed for this host yet.":
    case "Issues cannot be browsed for this project yet.":
      return problem(
        msg("This source doesn't support browsing issues here. Link another source in settings."),
        "issue-trackers",
      );
    case "GitHub could not find the requested issue.":
    case "Forgejo repository or pull request was not found.":
    case "TanStack Source answered HTTP 404.":
      return problem(
        msg(
          "The issue service couldn't find the requested data. Check the repository and your access.",
        ),
      );
    case "A repository was named that GitHub cannot address.":
    case "An Azure DevOps scope is named `organization/project`.":
    case "TanStack Source issues live in owner/name repositories.":
    case "Specify a Forgejo repository as owner/repository or its full server URL.":
    case "Could not resolve the Forgejo repository remote.":
      return problem(
        msg(
          "The issue service couldn't use this project's repository address. Check the remote URL.",
        ),
      );
    case "Linear could not be reached.":
    case "Could not reach TanStack Source.":
    case "Failed to fetch":
    case "fetch failed":
    case "NetworkError when attempting to fetch resource.":
      return problem(msg("Couldn't connect to the issue service. Check the network and retry."));
    case "Could not write the Azure DevOps request body.":
      return problem(
        msg(
          "The server couldn't save a temporary file for Azure DevOps. Check disk space and write access.",
        ),
      );
  }
  if (
    message.startsWith("No TanStack Source credential for ") ||
    message.startsWith("The src CLI could not hand over a credential for ") ||
    message === "TanStack Source answered HTTP 401."
  ) {
    return problem(msg("Check your TanStack Source login in settings."), "tanstack-source");
  }
  if (/^TanStack Source host .+ is turned off in Settings/.test(message)) {
    return problem(msg("Turn on this TanStack Source host in settings."), "tanstack-source");
  }
  if (
    message.startsWith("No matching Forgejo login.") ||
    message.startsWith("Authenticate this server with `fj auth login`") ||
    message.startsWith("fj has no credentials for this server.") ||
    message.startsWith("fj authentication storage is invalid.") ||
    message === "Could not read fj authentication storage." ||
    message.startsWith("Forgejo API request failed (HTTP 401)")
  ) {
    return problem(
      msg("Sign in to Forgejo on the server with fj or tea, then retry."),
      "source-control",
    );
  }
  if (
    message.startsWith("Forgejo denied access.") ||
    message.startsWith("Forgejo API request failed (HTTP 403)") ||
    message === "TanStack Source answered HTTP 403." ||
    /^(?:Forbidden|Permission denied|Access denied)\.?$/i.test(message)
  ) {
    return problem(
      msg("Access denied. Check that your account can read this project's issues."),
      message.startsWith("TanStack Source") ? "tanstack-source" : "source-control",
    );
  }
  if (
    /^(?:(?:GitHub|GitLab|Forgejo|Azure DevOps) API rate limit exceeded\.|Linear's rate limit was reached\.|Too many requests\.?)$/i.test(
      message,
    ) ||
    message.startsWith("Forgejo API request failed (HTTP 429)") ||
    message === "TanStack Source answered HTTP 429."
  ) {
    return problem(msg("The issue service is limiting requests. Wait a while and retry."));
  }
  if (
    /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT)\b/.test(message) ||
    /^(?:Failed to fetch remote environment endpoint .+ \(TypeError: Failed to fetch\)\.|Remote environment endpoint .+ timed out after \d+ms\.)$/.test(
      message,
    ) ||
    message.startsWith("The src CLI did not hand over a credential for ")
  ) {
    return problem(msg("The request timed out or couldn't connect. Try again later."));
  }
  if (/^The cursor was not one (?:GitLab|Forgejo|Azure DevOps) handed out\.$/.test(message)) {
    return problem(msg("The next page is no longer available. Refresh the issue list."));
  }
  if (
    /^(?:GitHub|GitLab|Azure DevOps) returned an unreadable (?:listIssues|getViewer) response\.$/.test(
      message,
    ) ||
    /^Linear returned (?:HTTP \d+ with )?an unexpected body\.$/.test(message) ||
    message === "TanStack Source returned an unreadable response." ||
    /^Forgejo returned an (?:oversized or invalid|invalid account|invalid) response\.$/.test(
      message,
    ) ||
    /^Forgejo (?:API )?response exceeded the output (?:size )?limit\.$/.test(message) ||
    message === "GitLab returned no username for the signed-in account."
  ) {
    return problem(
      msg("The issue service returned data the server couldn't read. Try again later."),
    );
  }
  if (
    message === "The GitHub issue request failed." ||
    message === "The issue tracker request failed." ||
    /^(?:Forgejo|GitLab|Azure DevOps) CLI command failed\.$/.test(message) ||
    message.startsWith("Forgejo API request failed") ||
    message === "Invalid Forgejo API path." ||
    /^TanStack Source answered HTTP \d+\.$/.test(message) ||
    message === "Linear refused the request."
  ) {
    return problem(msg("The issue service couldn't complete the request. Try again later."));
  }
  return { message: detail };
}

type Notice = IssueProblem & {
  environments: Set<EnvironmentId>;
  projects: Set<string>;
};

export function issueNotices(
  group: {
    tracker: IssueTrackerSummary;
    errors: ReadonlyArray<{ environmentId: EnvironmentId; projectTitle: string; message: string }>;
  },
  shown: ReadonlyMap<EnvironmentId, HeldIssuePage>,
  resolve: MessageResolver,
) {
  const notices = new Map<string, Notice>();
  const add = (environmentId: EnvironmentId, detail: string | null, projectTitle?: string) => {
    const problem = describeIssueError(detail, resolve);
    const notice = notices.get(problem.message) ?? {
      ...problem,
      environments: new Set<EnvironmentId>(),
      projects: new Set<string>(),
    };
    notice.environments.add(environmentId);
    if (projectTitle) notice.projects.add(projectTitle);
    notices.set(problem.message, notice);
  };
  const key = issueTrackerKey(group.tracker);
  for (const [environmentId, page] of shown) {
    for (const tracker of page.answer.trackers) {
      if (!tracker.configured && issueTrackerKey(tracker) === key)
        add(environmentId, tracker.detail);
    }
  }
  for (const error of group.errors) {
    // A project bound to Linear can also have a git remote. Its error can land in the other group.
    const covered = shown
      .get(error.environmentId)
      ?.answer.trackers.some((tracker) => !tracker.configured && tracker.detail === error.message);
    if (!covered) add(error.environmentId, error.message, error.projectTitle);
  }
  return [...notices.values()];
}
