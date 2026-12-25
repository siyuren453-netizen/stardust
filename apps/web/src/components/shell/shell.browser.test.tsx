import { ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { AgentStatusMark } from "./AgentStatusMark";
import { PageTopBar } from "./PageTopBar";
import { ShellStatusBar, useHasShellStatusBar } from "./ShellStatusBar";

import "~/index.css";

const claude = ProviderDriverKind.make("claudeAgent");

describe("AgentStatusMark", () => {
  it("renders a static emerald running ring with zero persistent CSS animations", async () => {
    document.documentElement.setAttribute("data-theme-id", "stardust");
    await using screen = await render(
      <>
        {(["running", "waiting", "error", "unread", "idle"] as const).map((status) => (
          <AgentStatusMark key={status} driverKind={claude} displayName="Claude" status={status} />
        ))}
      </>,
    );
    const marks = [...screen.container.querySelectorAll("[data-agent-status]")];
    expect(
      marks.map((mark) => [mark.getAttribute("data-agent-status"), !!mark.querySelector("circle")]),
    ).toEqual([
      ["running", true],
      ["waiting", true],
      ["error", true],
      ["unread", true],
      ["idle", false],
    ]);
    const runningMark = screen.container.querySelector('[data-agent-status="running"]')!;
    const runningCircles = runningMark.querySelectorAll("circle");
    expect(runningCircles).toHaveLength(2);
    const runningStroke = getComputedStyle(runningCircles[1]!).stroke;
    expect(runningStroke).not.toBe("rgb(128, 132, 141)");
    for (const status of ["running", "waiting", "error", "unread"] as const) {
      const mark = screen.container.querySelector(`[data-agent-status="${status}"]`)!;
      for (const circle of mark.querySelectorAll("circle")) {
        expect(circle.getAnimations()).toHaveLength(0);
      }
      for (const svg of mark.querySelectorAll("svg")) {
        expect(svg.className.baseVal).not.toContain("visible-animate-spin");
      }
    }
    document.documentElement.removeAttribute("data-theme-id");
  });
});

function ShellStatusBarProbe() {
  const hasBar = useHasShellStatusBar();
  return <output data-testid="has-shell-status-bar">{String(hasBar)}</output>;
}

describe("ShellStatusBar", () => {
  it("keeps useHasShellStatusBar active while hiding the floating capsule when idle", async () => {
    await using screen = await render(
      <>
        <ShellStatusBarProbe />
        <ShellStatusBar />
      </>,
    );
    expect(screen.getByTestId("has-shell-status-bar").element().textContent).toBe("true");
    expect(screen.container.querySelector("[data-shell-status-capsule-host]")).not.toBeNull();
    expect(screen.container.querySelector('[data-shell-status-pill="visible"]')).toBeNull();
  });
});

describe("PageTopBar", () => {
  it("keeps actions clear of the Windows caption buttons", async () => {
    document.documentElement.classList.add("wco");
    document.documentElement.style.setProperty("--wco-caption-right", "138px");
    await using screen = await render(
      <div style={{ width: 670 }}>
        <PageTopBar
          title="总览"
          tags={<span>在线</span>}
          actions={<button type="button">新任务</button>}
        />
      </div>,
    );
    const bar = screen.container.querySelector<HTMLElement>("[data-page-top-bar]")!;
    const action = screen.getByRole("button", { name: "新任务" }).element();
    expect(
      bar.getBoundingClientRect().right - action.getBoundingClientRect().right,
    ).toBeGreaterThanOrEqual(138);
    document.documentElement.style.removeProperty("--wco-caption-right");
    document.documentElement.classList.remove("wco");
  });

  it("drags the window from the bar but not from links and buttons in its tags", async () => {
    await using screen = await render(
      <PageTopBar
        title="总览"
        tags={<a href="#queue">等你处理</a>}
        actions={<button>新任务</button>}
      />,
    );
    const region = (element: Element) =>
      getComputedStyle(element).getPropertyValue("-webkit-app-region").trim();
    const bar = screen.container.querySelector("[data-page-top-bar]")!;
    expect(region(bar)).toBe("drag");
    expect(region(screen.getByRole("link", { name: "等你处理" }).element())).toBe("no-drag");
    expect(region(screen.getByRole("button", { name: "新任务" }).element())).toBe("no-drag");
  });
});
