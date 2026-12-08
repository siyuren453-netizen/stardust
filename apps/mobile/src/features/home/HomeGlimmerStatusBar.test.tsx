import type { EnvironmentId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  environments: [] as ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label?: string;
    readonly connection: { readonly phase: string };
  }>,
  symbols: [] as Array<{ name: string; size?: number; tintColorClassName?: string }>,
  themeId: "t3-code" as string,
  getGlimmerDepthTokens: vi.fn(() => ({ t3: "#888888" })),
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { name: string; size?: number; tintColorClassName?: string }) => {
    harness.symbols.push(props);
    return <span data-symbol={props.name} />;
  },
}));
vi.mock("../../components/ui/GlimmerLampDot", () => ({
  GlimmerLampDot: () => <span data-dot="online" />,
}));
vi.mock("../../lib/glimmerDepthSurface", () => ({
  getGlimmerDepthTokens: harness.getGlimmerDepthTokens,
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({ environments: harness.environments }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeId: harness.themeId, themeAppearance: "light" }),
}));

import { HomeGlimmerStatusBar } from "./HomeGlimmerStatusBar";

describe("HomeGlimmerStatusBar", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    harness.symbols = [];
    harness.themeId = "t3-code";
    harness.getGlimmerDepthTokens.mockClear();
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
  });

  it("shows a right chevron when online and opens system metrics on press", async () => {
    harness.environments = [
      {
        environmentId: "env-1" as EnvironmentId,
        connection: { phase: "connected" },
      },
    ];
    const onOpenSystemMetrics = vi.fn();
    const onOpenEnvironments = vi.fn();

    await act(async () =>
      root.render(
        <HomeGlimmerStatusBar
          selectedEnvironmentId={null}
          onOpenSystemMetrics={onOpenSystemMetrics}
          onOpenEnvironments={onOpenEnvironments}
        />,
      ),
    );

    expect(container.textContent).toContain("Host online");
    expect(harness.symbols).toContainEqual({
      name: "chevron.right",
      size: 9,
      tintColorClassName: "accent-icon-muted",
    });

    const button = container.querySelector("button");
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(onOpenSystemMetrics).toHaveBeenCalledTimes(1);
    expect(onOpenEnvironments).not.toHaveBeenCalled();
  });

  it("keeps opening environments when offline and shows the right chevron", async () => {
    harness.environments = [];
    const onOpenSystemMetrics = vi.fn();
    const onOpenEnvironments = vi.fn();

    await act(async () =>
      root.render(
        <HomeGlimmerStatusBar
          selectedEnvironmentId={null}
          onOpenSystemMetrics={onOpenSystemMetrics}
          onOpenEnvironments={onOpenEnvironments}
        />,
      ),
    );

    expect(container.textContent).toContain("Host offline");
    expect(harness.symbols).toContainEqual({
      name: "chevron.right",
      size: 9,
      tintColorClassName: "accent-icon-muted",
    });

    const button = container.querySelector("button");
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(onOpenEnvironments).toHaveBeenCalledTimes(1);
    expect(onOpenSystemMetrics).not.toHaveBeenCalled();
    expect(harness.getGlimmerDepthTokens).not.toHaveBeenCalled();
  });

  it("shows online host counts and selected host name in multi-host mode", async () => {
    const macId = "env-mac" as EnvironmentId;
    const winId = "env-win" as EnvironmentId;
    harness.environments = [
      { environmentId: macId, label: "Mac Studio", connection: { phase: "connected" } },
      { environmentId: winId, label: "Win Desk", connection: { phase: "offline" } },
    ];

    await act(async () => root.render(<HomeGlimmerStatusBar selectedEnvironmentId={null} />));
    expect(container.textContent).toContain("1/2 hosts online");

    await act(async () => root.render(<HomeGlimmerStatusBar selectedEnvironmentId={macId} />));
    expect(container.textContent).toContain("Mac Studio online");

    await act(async () => root.render(<HomeGlimmerStatusBar selectedEnvironmentId={winId} />));
    expect(container.textContent).toContain("Win Desk offline");

    harness.environments = [
      { environmentId: macId, label: "Mac Studio", connection: { phase: "offline" } },
      { environmentId: winId, label: "Win Desk", connection: { phase: "offline" } },
    ];
    await act(async () => root.render(<HomeGlimmerStatusBar selectedEnvironmentId={null} />));
    expect(container.textContent).toContain("All 2 hosts offline");

    harness.environments = [
      { environmentId: macId, label: "Mac Studio", connection: { phase: "connected" } },
    ];
    await act(async () =>
      root.render(<HomeGlimmerStatusBar compact selectedEnvironmentId={null} />),
    );
    expect(container.textContent).toContain("Online");
  });
});
