export type ThreadOptionalFeature = "pullRequestsEnabled" | "issuesEnabled";

export function isThreadOptionalFeatureEnabled(
  connected: boolean,
  settings:
    | { readonly pullRequestsEnabled?: boolean; readonly issuesEnabled?: boolean }
    | undefined,
  feature: ThreadOptionalFeature,
): boolean {
  return connected && settings?.[feature] === true;
}

export function isPullRequestActionAllowed(
  enabled: boolean,
  action: "open_pr" | "create_pr" | "commit_push_pr" | "commit" | "push" | "pull",
): boolean {
  return enabled || (action !== "open_pr" && action !== "create_pr" && action !== "commit_push_pr");
}
