import { describe, expect, it } from "vite-plus/test";
import { isThreadOptionalFeatureEnabled } from "./thread-optional-feature-gate";

describe("thread optional feature gates", () => {
  it("hides pull requests and issues when the connected computer disables them", () => {
    expect(
      isThreadOptionalFeatureEnabled(true, { pullRequestsEnabled: false }, "pullRequestsEnabled"),
      "核心入口不能删，可选入口必须受开关控制",
    ).toBe(false);
    expect(
      isThreadOptionalFeatureEnabled(true, { issuesEnabled: false }, "issuesEnabled"),
      "核心入口不能删，可选入口必须受开关控制",
    ).toBe(false);
  });

  it("shows each optional feature when its connected computer enables it", () => {
    expect(
      isThreadOptionalFeatureEnabled(true, { pullRequestsEnabled: true }, "pullRequestsEnabled"),
      "核心入口不能删，可选入口必须受开关控制",
    ).toBe(true);
    expect(
      isThreadOptionalFeatureEnabled(true, { issuesEnabled: true }, "issuesEnabled"),
      "核心入口不能删，可选入口必须受开关控制",
    ).toBe(true);
  });

  it("treats disconnected and old servers as disabled", () => {
    expect(
      isThreadOptionalFeatureEnabled(false, { pullRequestsEnabled: true }, "pullRequestsEnabled"),
      "核心入口不能删，可选入口必须受开关控制",
    ).toBe(false);
    expect(
      isThreadOptionalFeatureEnabled(true, undefined, "issuesEnabled"),
      "核心入口不能删，可选入口必须受开关控制",
    ).toBe(false);
  });
});

import { isPullRequestActionAllowed } from "./thread-optional-feature-gate";

it("keeps core Git actions while hiding pull request actions", () => {
  expect(
    isPullRequestActionAllowed(false, "open_pr"),
    "核心入口不能删，可选入口必须受开关控制",
  ).toBe(false);
  expect(
    isPullRequestActionAllowed(false, "create_pr"),
    "核心入口不能删，可选入口必须受开关控制",
  ).toBe(false);
  expect(
    isPullRequestActionAllowed(false, "commit_push_pr"),
    "核心入口不能删，可选入口必须受开关控制",
  ).toBe(false);
  expect(
    isPullRequestActionAllowed(false, "commit"),
    "核心入口不能删，可选入口必须受开关控制",
  ).toBe(true);
  expect(isPullRequestActionAllowed(false, "push"), "核心入口不能删，可选入口必须受开关控制").toBe(
    true,
  );
});
