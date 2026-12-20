import { expect, it } from "vite-plus/test";

import { isDedicatedDockPath } from "../../custom/AssistantSidebarEntry";
import type { FileRouteTypes } from "../../routeTree.gen";
import { isShellLessPath, isSidebarUtilityPage } from "./mainAppLocation";

const ROUTE_CLASSIFICATION: Record<FileRouteTypes["fullPaths"], "chat" | "utility" | "shell-less"> =
  {
    "/": "chat",
    "/approve-agent": "shell-less",
    "/connect": "shell-less",
    "/connect-agent": "shell-less",
    "/guest": "shell-less",
    "/pair": "shell-less",
    "/welcome": "shell-less",
    "/board": "utility",
    "/bots": "utility",
    "/issues": "utility",
    "/metrics": "utility",
    "/new": "chat",
    "/orchestrator": "utility",
    "/overview": "utility",
    "/pull-requests": "utility",
    "/rooms": "utility",
    "/schedule": "utility",
    "/settings": "utility",
    "/transfer": "utility",
    "/mail": "utility",
    "/guard": "utility",
    "/usage": "utility",
    "/workflows": "utility",
    "/projects/$projectKey": "utility",
    "/$environmentId/$threadId": "chat",
    "/draft/$draftId": "chat",
    "/settings/about": "utility",
    "/settings/access": "utility",
    "/settings/accounts": "utility",
    "/settings/appearance": "utility",
    "/settings/archived": "utility",
    "/settings/beta": "utility",
    "/settings/browser": "utility",
    "/settings/chat": "utility",
    "/settings/connections": "utility",
    "/settings/devices": "utility",
    "/settings/diagnostics": "utility",
    "/settings/diffs": "utility",
    "/settings/general": "utility",
    "/settings/integrations": "utility",
    "/settings/keybindings": "utility",
    "/settings/labs": "utility",
    "/settings/maintenance": "utility",
    "/settings/memory": "utility",
    "/settings/open-source-licenses": "utility",
    "/settings/projects": "utility",
    "/settings/providers": "utility",
    "/settings/scheduled-tasks": "utility",
    "/settings/secrets": "utility",
    "/settings/snap-shot": "utility",
    "/settings/source-control": "utility",
    "/settings/storage": "utility",
    "/settings/threads": "utility",
    "/settings/voice": "utility",
    "/settings/worktrees": "utility",
    "/threads/$environmentId/$threadId": "chat",
    "/bots/$assistantId/settings": "utility",
    "/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId": "chat",
  };

it.each(Object.entries(ROUTE_CLASSIFICATION))("classifies %s as %s", (template, classification) => {
  const pathname = template.replace(/\/\$[^/]+/g, "/sample-id");
  const utilityMessage = `Update isSidebarUtilityPage in apps/web/src/components/sidebar/mainAppLocation.ts for ${template}.`;
  const shellLessMessage = `Update isShellLessPath in apps/web/src/components/sidebar/mainAppLocation.ts for ${template}.`;

  expect(isSidebarUtilityPage(pathname), utilityMessage).toBe(classification === "utility");
  expect(isDedicatedDockPath(pathname), utilityMessage).toBe(classification === "utility");
  expect(isShellLessPath(pathname), shellLessMessage).toBe(classification === "shell-less");
});
