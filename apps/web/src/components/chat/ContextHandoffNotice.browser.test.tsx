import { GTProvider } from "gt-react";
import "~/index.css";
import zh from "../../i18n/translations/zh.json";
import { describe, expect, it, vi } from "vite-plus/test";
import { render, stubGlobal } from "../../../test/render";
import { applyThemePalette } from "~/themePalette";
import type { EnvironmentId, OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
const test = vi.hoisted(() => ({
  shells: [] as unknown[],
  create: vi.fn(),
  start: vi.fn(),
  settle: vi.fn(),
  compact: vi.fn(),
  navigate: vi.fn(),
  setPrompt: vi.fn(),
  existingDraft: undefined as string | undefined,
}));
vi.mock("../../state/entities", () => ({
  useThreadShell: (ref: { environmentId: string; threadId: string } | null) =>
    ref === null
      ? null
      : ((test.shells as EnvironmentThreadShell[]).find(
          (s) => s.environmentId === ref.environmentId && s.id === ref.threadId,
        ) ?? null),
  useThreadHandoffSummary: (ref: { environmentId: string; threadId: string }) => {
    const shells = (test.shells as EnvironmentThreadShell[]).filter(
      (s) => s.environmentId === ref.environmentId,
    );
    return {
      nextThreadId:
        shells.find((s) => s.continuedFromThreadId === ref.threadId && s.deletedAt === null)?.id ??
        null,
      pendingSubtasks: shells.filter(
        (s) =>
          s.lineage.relationshipToParent === "subagent" &&
          s.lineage.parentThreadId === ref.threadId &&
          s.deletedAt === null &&
          s.archivedAt === null &&
          s.runtime !== null &&
          ["preparing", "starting", "running", "waiting", "queued"].includes(s.runtime.status),
      ).length,
    };
  },
}));
vi.mock("../../composerDraftStore", async () => ({
  DraftId: (await import("effect/Schema")).String.pipe(
    (await import("effect/Schema")).brand("DraftId"),
  ),
  useComposerDraftStore: {
    getState: () => ({
      getComposerDraft: () =>
        test.existingDraft === undefined ? undefined : { prompt: test.existingDraft },
      setPrompt: test.setPrompt,
    }),
  },
}));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { create: "create", startTurn: "start", settle: "settle" },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (name: "create" | "start" | "settle") => test[name],
}));
vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => test.navigate,
}));
vi.mock("../files/projectFilesQueryState", () => ({
  useProjectFileQuery: () => ({ data: null, error: null, isPending: false, refresh: vi.fn() }),
}));
vi.mock("../ui/popover", () => ({
  Popover: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverTrigger: ({
    children,
    render: _render,
    ...props
  }: {
    children: React.ReactNode;
    render: React.ReactNode;
  }) => <button {...props}>{children}</button>,
  PopoverPopup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PopoverTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));
import { ContextHandoffNotice } from "./ContextHandoffNotice";
import { hasHandoffBudgetFailure } from "./contextHandoff";
const env = "fictional" as EnvironmentId;
const shell = {
  id: "old-thread",
  environmentId: env,
  projectId: "fixture-project",
  title: "虚构长会话",
  itemCount: 725,
  activeProviderThreadId: "provider",
  modelSelection: { instanceId: "codex", model: "gpt-6-astra" },
  runtimeMode: "auto",
  interactionMode: "default",
  branch: null,
  worktreePath: "/fictional",
  lineage: { relationshipToParent: null, parentThreadId: null },
  deletedAt: null,
} as unknown as EnvironmentThreadShell;
const failure =
  "Insufficient context allowance for the provider handoff. Compact the target conversation or use a larger-context model; the current request has not been truncated.";
const fixture = (message = failure) =>
  ({
    runs: [{ id: "failed-run", ordinal: 20, status: "failed", userMessageId: "request" }],
    turnItems: [
      { id: "error", runId: "failed-run", type: "error", failure: { code: null, message } },
    ],
    messages: [],
    providerTurns: [],
  }) as unknown as OrchestrationV2ThreadProjection;
function setup() {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  const local = stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  test.shells = [shell];
  test.existingDraft = undefined;
  for (const command of [test.create, test.start, test.settle])
    command.mockReset().mockResolvedValue({ _tag: "Success" });
  return { storage, [Symbol.dispose]: () => local[Symbol.dispose]() };
}
const probe = (projection = fixture(), canCompact = true, enabled = false, battery = false) => (
  <GTProvider locale="zh" translations={{ zh, en: {} } as never}>
    <ContextHandoffNotice
      environmentId={env}
      thread={shell}
      projection={projection}
      cwd="/fictional"
      enabled={enabled}
      battery={battery}
      disabled={false}
      onCompact={canCompact ? test.compact : undefined}
    />
  </GTProvider>
);
describe("handoff budget recovery", () => {
  it("shows recovery even when long-conversation reminders are disabled, without ordinary retry", async () => {
    using _setup = setup();
    await using screen = await render(probe());
    await expect
      .element(screen.getByRole("button", { name: "准备新会话读取旧记录" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "交接到新会话", exact: true }))
      .not.toBeInTheDocument();
    await screen.getByRole("button", { name: "压缩当前会话" }).click();
    expect(test.compact).toHaveBeenCalledOnce();
    expect(test.start).not.toHaveBeenCalled();
  });
  it("prepares a receiving draft without starting or settling a task; navigation waits for its shell", async () => {
    using _setup = setup();
    await using screen = await render(probe());
    await screen.getByRole("button", { name: "准备新会话读取旧记录" }).click();
    await vi.waitFor(() => expect(test.setPrompt).toHaveBeenCalledOnce());
    const created = test.create.mock.calls[0]![0].input;
    const sent = {
      threadId: created.threadId,
      message: { text: test.setPrompt.mock.calls[0]![1] },
    };
    expect(test.start).not.toHaveBeenCalled();
    expect(test.settle).not.toHaveBeenCalled();
    expect(created.continuationOfThreadId).toBe("old-thread");
    expect(created.threadId).not.toBe("old-thread");
    expect(sent.threadId).toBe(created.threadId);
    expect(sent.message.text).toContain("本次只接收交接");
    expect(sent.message.text).toContain("nextPosition");
    expect(sent.message.text).toContain("old-thread");
    expect(test.navigate).not.toHaveBeenCalled();
    test.shells.push({ ...shell, id: created.threadId });
    await screen.rerender(probe());
    await vi.waitFor(() =>
      expect(test.navigate).toHaveBeenCalledWith({
        to: "/$environmentId/$threadId",
        params: { environmentId: env, threadId: created.threadId },
      }),
    );
  });
  it("reuses the same new thread after a lost first-send response and does not settle old history early", async () => {
    using _setup = setup();
    test.start.mockRejectedValueOnce(new Error("connection lost"));
    await using screen = await render(probe());
    await screen
      .getByRole("textbox", { name: "交接后继续事项（可选）" })
      .fill("只核对B方案，不修改文件");
    await screen.getByRole("button", { name: "交接并继续指定事项" }).click();
    await expect.element(screen.getByText("connection lost")).toBeVisible();
    expect(test.settle).not.toHaveBeenCalled();
    expect(test.setPrompt).not.toHaveBeenCalled();
    expect(test.start.mock.calls[0]![0].input.message.text).toContain("只核对B方案，不修改文件");
    await screen.getByRole("button", { name: "交接并继续指定事项" }).click();
    await vi.waitFor(() => expect(test.settle).toHaveBeenCalledOnce());
    expect(test.create.mock.calls[1]![0].input.threadId).toBe(
      test.create.mock.calls[0]![0].input.threadId,
    );
    expect(test.start.mock.calls[1]![0].input.commandId).toBe(
      test.start.mock.calls[0]![0].input.commandId,
    );
  });
  it("keeps an explicitly authorized retry scope across reload instead of reverting to draft mode", async () => {
    using state = setup();
    state.storage.set(
      `t3-context-handoff:${env}:${shell.id}`,
      JSON.stringify({
        nextThreadId: "previously-created",
        continueInstructions: "只核对B方案，不修改文件",
      }),
    );
    await using screen = await render(probe());
    await expect
      .element(screen.getByRole("textbox", { name: "交接后继续事项（可选）" }))
      .toBeDisabled();
    await screen.getByRole("button", { name: "交接并继续指定事项" }).click();
    await vi.waitFor(() => expect(test.start).toHaveBeenCalledOnce());
    expect(test.start.mock.calls[0]![0].input.threadId).toBe("previously-created");
    expect(test.start.mock.calls[0]![0].input.message.text).toContain("只核对B方案，不修改文件");
    expect(test.setPrompt).not.toHaveBeenCalled();
  });
  it("preserves an existing receiving draft instead of overwriting user text", async () => {
    using _setup = setup();
    test.existingDraft = "用户已经写好的新要求";
    await using screen = await render(probe());
    await screen.getByRole("button", { name: "准备新会话读取旧记录" }).click();
    await vi.waitFor(() => expect(test.create).toHaveBeenCalledOnce());
    expect(test.setPrompt).not.toHaveBeenCalled();
    expect(test.start).not.toHaveBeenCalled();
    expect(test.settle).not.toHaveBeenCalled();
  });
  it("keeps fresh-thread recovery available for providers without compaction", async () => {
    using _setup = setup();
    await using screen = await render(probe(fixture(), false));
    await expect
      .element(screen.getByRole("button", { name: "准备新会话读取旧记录" }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "压缩当前会话" }))
      .not.toBeInTheDocument();
  });
  it("does not misclassify rate limits or old failures after successful compaction", async () => {
    using _setup = setup();
    expect(hasHandoffBudgetFailure(fixture("Claude API rate limit reached."))).toBe(false);
    const old = fixture();
    const compacted = {
      ...old,
      runs: [
        ...old.runs,
        {
          ...old.runs[0]!,
          id: "compact-run" as (typeof old.runs)[0]["id"],
          ordinal: 21,
          status: "completed" as const,
        },
      ],
    };
    expect(hasHandoffBudgetFailure(compacted)).toBe(false);
    await using screen = await render(probe(compacted));
    expect(screen.container.childElementCount).toBe(0);
  });
  it("does not infer success from an unrelated run's error", () => {
    using _setup = setup();
    const old = fixture();
    expect(
      hasHandoffBudgetFailure({
        ...old,
        runs: [{ ...old.runs[0]!, id: "another" as (typeof old.runs)[0]["id"] }],
      }),
    ).toBe(false);
  });
});

it("keeps context management reachable after dismissing ordinary reminders", async () => {
  using state = setup();
  const projection = {
    ...fixture(),
    runs: [],
    turnItems: [],
    providerTurns: [
      { providerThreadId: "provider", tokenUsage: { usedTokens: 214000, maxTokens: 258000 } },
    ],
  } as unknown as OrchestrationV2ThreadProjection;
  await using screen = await render(probe(projection, false, true));
  await expect.element(screen.getByRole("heading", { name: "上下文", exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "关闭普通提醒" }).click();
  await expect.element(screen.getByRole("button", { name: "恢复普通提醒" })).toBeVisible();
  expect(test.start).not.toHaveBeenCalled();
  expect(test.create).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "恢复普通提醒" }).click();
  expect(state.storage.get(`t3-context-handoff:${env}:${shell.id}:dismissed`)).toBe("false");
});

describe("V9 compact context ring capsule", () => {
  it("renders hollow ring + localized context label on wide screens and keeps accessible name", async () => {
    using _setup = setup();
    const projection = {
      ...fixture(),
      runs: [],
      turnItems: [],
      providerTurns: [
        { providerThreadId: "provider", tokenUsage: { usedTokens: 18_000, maxTokens: 100_000 } },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    await using screen = await render(
      <div data-slot="composer-host" style={{ width: 560 }}>
        <div data-composer-leading="">{probe(projection, true, true)}</div>
      </div>,
    );
    const trigger = screen.container.querySelector<HTMLButtonElement>("[data-context-handoff]");
    expect(trigger).not.toBeNull();
    expect(trigger!.textContent).toBe("上下文 18%");
    expect(trigger!.getAttribute("aria-label")).toBe("上下文占用 18%");
    expect(trigger!.querySelector("[data-v9-ctx-ring]")).not.toBeNull();
    expect(trigger!.querySelector("svg")).toBeNull();
    expect(trigger!.style.getPropertyValue("--apple-context-progress")).toBe("18%");
    expect(trigger!.getAttribute("data-v9-ctx-tone")).toBe("normal");
    const pct = trigger!.querySelector<HTMLElement>("[data-v9-ctx-pct]");
    expect(pct).not.toBeNull();
    expect(getComputedStyle(pct!).display).not.toBe("none");
  });

  it("collapses to ring-only (30x30) at <=460px composer width while keeping ring visible", async () => {
    using _setup = setup();
    const projection = {
      ...fixture(),
      runs: [],
      turnItems: [],
      providerTurns: [
        { providerThreadId: "provider", tokenUsage: { usedTokens: 18_000, maxTokens: 100_000 } },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    await using screen = await render(
      <div data-slot="composer-host" style={{ width: 360 }}>
        <div data-composer-leading="">{probe(projection, true, true)}</div>
      </div>,
    );
    const trigger = screen.container.querySelector<HTMLButtonElement>("[data-context-handoff]");
    expect(trigger).not.toBeNull();
    const ring = trigger!.querySelector<HTMLElement>("[data-v9-ctx-ring]");
    const pct = trigger!.querySelector<HTMLElement>("[data-v9-ctx-pct]");
    expect(ring).not.toBeNull();
    expect(pct).not.toBeNull();
    expect(getComputedStyle(pct!).display).toBe("none");
    expect(getComputedStyle(ring!).display).toBe("block");
    expect(Math.round(trigger!.getBoundingClientRect().width)).toBe(30);
    expect(Math.round(trigger!.getBoundingClientRect().height)).toBe(30);
  });

  it.each([
    ["light", 27, "rgb(72, 74, 82)", "rgba(0, 0, 0, 0.035)", "rgb(37, 99, 235)"],
    [
      "light",
      85,
      "rgb(146, 64, 14)",
      "color(srgb 0.85098 0.466667 0.0235294 / 0.16)",
      "rgb(217, 119, 6)",
    ],
    ["dark", 27, "rgb(164, 167, 174)", "rgba(255, 255, 255, 0.05)", "rgb(110, 162, 255)"],
    [
      "dark",
      85,
      "rgb(244, 198, 112)",
      "color(srgb 0.941176 0.705882 0.298039 / 0.16)",
      "rgb(240, 180, 76)",
    ],
  ] as const)(
    "keeps one Cobalt B context ring in Stardust %s at %i%%",
    async (mode, usage, text, background, ringColor) => {
      using _setup = setup();
      const root = document.documentElement;
      const beforeTheme = root.getAttribute("data-theme-id");
      const beforeStyle = root.getAttribute("style");
      const beforeDark = root.classList.contains("dark");
      using _theme = {
        [Symbol.dispose]: () => {
          if (beforeTheme === null) root.removeAttribute("data-theme-id");
          else root.setAttribute("data-theme-id", beforeTheme);
          if (beforeStyle === null) root.removeAttribute("style");
          else root.setAttribute("style", beforeStyle);
          root.classList.toggle("dark", beforeDark);
        },
      };
      // The Glimmer shell reads text and tone colors from the palette the app applies at startup.
      root.classList.toggle("dark", mode === "dark");
      applyThemePalette("stardust", mode);
      const projection = {
        ...fixture(),
        runs: [],
        turnItems: [],
        providerTurns: [
          {
            providerThreadId: "provider",
            tokenUsage: { usedTokens: usage * 1000, maxTokens: 100_000 },
          },
        ],
      } as unknown as OrchestrationV2ThreadProjection;
      await using screen = await render(
        <div data-slot="composer-shell">
          <div data-slot="composer-host" style={{ width: 560 }}>
            <div data-composer-leading="">{probe(projection, true, true)}</div>
          </div>
        </div>,
      );
      const trigger = screen.container.querySelector<HTMLButtonElement>("[data-context-handoff]")!;
      const ring = trigger.querySelector("[data-v9-ctx-ring]")!;
      expect(trigger.textContent).toBe(`上下文 ${usage}%`);
      expect(getComputedStyle(trigger, "::before").content).toBe("none");
      expect(getComputedStyle(trigger, "::before").display).toBe("none");
      expect(trigger.querySelectorAll("[data-v9-ctx-ring]")).toHaveLength(1);
      expect(getComputedStyle(trigger).color).toBe(text);
      expect(getComputedStyle(trigger).backgroundColor).toBe(background);
      expect(getComputedStyle(trigger).height).toBe("30px");
      expect(getComputedStyle(trigger).borderRadius).toBe("999px");
      expect(getComputedStyle(ring).width).toBe("14px");
      expect(getComputedStyle(ring).backgroundImage).toContain(`${ringColor} ${usage}%`);

      await screen.rerender(
        <div data-slot="composer-host" style={{ width: 360 }}>
          <div data-composer-leading="">{probe(projection, true, true, true)}</div>
        </div>,
      );
      const battery = screen.getByRole("button", { name: `上下文占用 ${usage}%` }).element();
      const fill = battery.querySelector<HTMLElement>("span[aria-hidden] > span")!;
      expect(fill.getBoundingClientRect().width).toBeGreaterThan(0);
      expect(fill.getBoundingClientRect().height).toBeGreaterThan(0);
    },
  );

  it("preserves high-usage warning tone and strong reminder state", async () => {
    using _setup = setup();
    const projection = {
      ...fixture(),
      runs: [],
      turnItems: [],
      providerTurns: [
        { providerThreadId: "provider", tokenUsage: { usedTokens: 86_000, maxTokens: 100_000 } },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    await using screen = await render(probe(projection, true, true));
    const trigger = screen.container.querySelector<HTMLButtonElement>("[data-context-handoff]");
    expect(trigger).not.toBeNull();
    expect(trigger!.textContent).toBe("上下文 86%");
    expect(trigger!.getAttribute("data-v9-ctx-tone")).toBe("warn");
    expect(trigger!.getAttribute("data-context-handoff")).toBe("strong");
  });
});
