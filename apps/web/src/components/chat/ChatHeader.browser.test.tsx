import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

const persisted = vi.hoisted(() => ({ title: "" }));
const openMenu = vi.hoisted(() => vi.fn());
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() =>
    async ({ input }: { input: { title: string } }) => {
      persisted.title = input.title;
      return { _tag: "Success" };
    }) as never,
}));
vi.mock(import("~/hooks/useThreadActionMenu"), () => ({
  useThreadActionMenu: () => ({ openMenu, closeMenu: () => {}, readMenu: () => null }),
}));

import { render, stubGlobal } from "../../../test/render";
import { ShellStatusBar } from "../shell/ShellStatusBar";
import { SidebarProvider } from "../ui/sidebar";
import { ChatHeader } from "./ChatHeader";

function header(title: string) {
  return (
    <>
      <ChatHeader
        activeThreadEnvironmentId={EnvironmentId.make("environment")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle={title}
        isServerThread
        activeProject={null}
        parentThreadLink={null}
        onOpenThread={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
      />
      <div tabIndex={0}>Outside rename</div>
    </>
  );
}

it.each(["blur", "Enter"] as const)(
  "preserves a concurrent title update when an untouched rename ends with %s",
  async (finish) => {
    persisted.title = "T3 workspace";
    await using screen = await render(header(persisted.title));
    const displayTitle = "Glimmer workspace";
    await screen.getByRole("button", { name: `Thread actions for ${displayTitle}` }).dblClick();
    const input = screen.getByRole("textbox", { name: "Thread title" });
    await expect.element(input).toHaveValue(displayTitle);
    expect(persisted.title).toBe("T3 workspace");

    persisted.title = "Fix login redirect";
    await screen.rerender(header(persisted.title));
    if (finish === "Enter") await userEvent.keyboard("{Enter}");
    else await screen.getByText("Outside rename").click();

    await expect.element(input).not.toBeInTheDocument();
    expect(persisted.title).toBe("Fix login redirect");

    await screen.rerender(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for Fix login redirect" }).dblClick();
    await screen.getByRole("textbox", { name: "Thread title" }).fill("My edited title");
    persisted.title = "Another concurrent title";
    await screen.rerender(header(persisted.title));
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("textbox", { name: "Thread title" }))
      .not.toBeInTheDocument();
    expect(persisted.title).toBe("My edited title");
  },
);

it("opens the thread menu on a desktop title click without waiting", async () => {
  openMenu.mockClear();
  using _bridge = stubGlobal("desktopBridge", {});
  await using screen = await render(header("New thread"));
  await screen.getByRole("button", { name: "Thread actions for New thread" }).click();
  expect(openMenu).toHaveBeenCalledOnce();
});

it("keeps the Escape that cancels a rename from also reaching window shortcuts", async () => {
  persisted.title = "New thread";
  await using screen = await render(header(persisted.title));
  await screen.getByRole("button", { name: "Thread actions for New thread" }).dblClick();
  const input = screen.getByRole("textbox", { name: "Thread title" });
  await input.fill("Unsaved title");

  // The thread find bar closes from a window keydown listener that skips handled events.
  const windowEscapes: boolean[] = [];
  const recordEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") windowEscapes.push(event.defaultPrevented);
  };
  window.addEventListener("keydown", recordEscape);
  using _listener = {
    [Symbol.dispose]: () => window.removeEventListener("keydown", recordEscape),
  };
  await userEvent.keyboard("{Escape}");

  await expect.element(input).not.toBeInTheDocument();
  expect(persisted.title).toBe("New thread");
  expect(windowEscapes).toEqual([true]);
});

it("yields header quota and secondary chips at narrow widths so the title stays readable", async () => {
  const longTitle = "常驻总控排查跨项目定时任务调度异常与顶栏布局";
  await using screen = await render(
    <div style={{ width: 580 }}>
      <ChatHeader
        activeThreadEnvironmentId={EnvironmentId.make("environment")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle={longTitle}
        isServerThread
        activeProject={null}
        branch="t3/glimmer-desktop-hig-polish-1"
        machineLabel="Remote development workstation"
        machineKind="mac-mini"
        waiting="approval"
        parentThreadLink={null}
        onOpenThread={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
        actions={
          <div className="flex items-center gap-1">
            <button type="button" className="size-7">
              1
            </button>
            <button type="button" className="size-7">
              2
            </button>
            <button type="button" className="size-7">
              3
            </button>
            <button type="button" className="size-7">
              4
            </button>
          </div>
        }
      />
    </div>,
  );

  const quotaSlot = screen.container.querySelector<HTMLElement>("[data-chat-header-quota]")!;
  expect(getComputedStyle(quotaSlot).display).toBe("none");
  const titleButton = screen
    .getByRole("button", { name: `Thread actions for ${longTitle}` })
    .element();
  expect(titleButton.getBoundingClientRect().width).toBeGreaterThanOrEqual(200);
  expect(titleButton.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

  const status = screen.getByRole("status").element();
  expect(status).toHaveTextContent("Waiting for your approval");
  const { x, y, width, height } = status.getBoundingClientRect();
  expect(status.contains(document.elementFromPoint(x + width / 2, y + height / 2))).toBe(true);
  const firstTool = screen.getByRole("button", { name: "1", exact: true }).element();
  expect(x + width).toBeLessThanOrEqual(firstTool.getBoundingClientRect().left);
  openMenu.mockClear();
  (titleButton as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  expect(openMenu).toHaveBeenCalledOnce();
});

it("omits duplicate header quota on wide desktop when ShellStatusBar is mounted", async () => {
  await using screen = await render(
    <SidebarProvider>
      <div data-glimmer-shell="true" style={{ width: 1280 }}>
        <ChatHeader
          activeThreadEnvironmentId={EnvironmentId.make("environment")}
          activeThreadId={ThreadId.make("thread")}
          activeThreadTitle="Desktop thread"
          isServerThread
          activeProject={null}
          parentThreadLink={null}
          onOpenThread={() => {}}
          rightPanelOpen={false}
          onNewThreadInProject={() => {}}
        />
        <ShellStatusBar />
      </div>
    </SidebarProvider>,
  );

  expect(screen.container.querySelector("[data-chat-header-quota]")).toBeNull();
});

it("renders machine labels and remote machine icon in the chat header metadata", async () => {
  await using screen = await render(
    <div style={{ width: 640 }}>
      <ChatHeader
        activeThreadEnvironmentId={EnvironmentId.make("mac")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle="远程联调任务"
        isServerThread
        activeProject={null}
        machineLabel="rensiyu的Mac Mini"
        machineTooltip="rensiyu的Mac Mini"
        machineKind="mac-mini"
        parentThreadLink={null}
        onOpenThread={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
      />
    </div>,
  );

  const machineEl = screen.container.querySelector<HTMLElement>("[data-chat-header-machine]");
  expect(machineEl?.textContent).toBe("rensiyu的Mac Mini");
  expect(machineEl?.querySelector("svg")).not.toBeNull();

  await screen.rerender(
    <div style={{ width: 640 }}>
      <ChatHeader
        activeThreadEnvironmentId={EnvironmentId.make("local")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle="本机联调任务"
        isServerThread
        activeProject={null}
        machineLabel="本机"
        machineTooltip="本机 · DESKTOP-GKL51MT"
        parentThreadLink={null}
        onOpenThread={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
      />
    </div>,
  );

  const localMachineEl = screen.container.querySelector<HTMLElement>("[data-chat-header-machine]");
  expect(localMachineEl?.textContent).toBe("本机");
  expect(localMachineEl?.querySelector("svg")).toBeNull();
});
