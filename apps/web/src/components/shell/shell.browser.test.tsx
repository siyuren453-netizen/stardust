import { ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { AgentStatusMark } from "./AgentStatusMark";
import { PageTopBar } from "./PageTopBar";

import "~/index.css";

const claude = ProviderDriverKind.make("claudeAgent");

describe("AgentStatusMark", () => {
  it("draws a still ring for every state except idle", async () => {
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
    for (const circle of screen.container.querySelectorAll("circle")) {
      expect(circle.getAnimations()).toHaveLength(0);
    }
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
});
