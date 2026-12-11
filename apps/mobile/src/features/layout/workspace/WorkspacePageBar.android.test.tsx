import { NavigationContext } from "@react-navigation/native";
import { act, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", async () => {
  const { createContext } = await import("react");
  return {
    NavigationContext: createContext<{ canGoBack: () => boolean; goBack: () => void } | undefined>(
      undefined,
    ),
  };
});
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native-svg", () => ({
  default: (props: { children?: ReactNode }) => <svg>{props.children}</svg>,
  Path: () => <path />,
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  Pressable: (props: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  StyleSheet: { hairlineWidth: 1 },
  View: (props: { children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: (props: { children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../../components/ui/AndroidScreenHeader.android", () => ({
  AndroidHeaderIconButton: (props: {
    accessibilityLabel: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/AndroidAnchoredMenu.android", async () => {
  const { useState } = await import("react");
  return {
    AndroidAnchoredMenu: (props: {
      children: (open: () => void) => ReactNode;
      actions: ReadonlyArray<{ id: string; title: string; attributes?: { disabled?: boolean } }>;
      onPressAction: (event: { nativeEvent: { event: string } }) => void;
    }) => {
      const [open, setOpen] = useState(false);
      return (
        <>
          {props.children(() => setOpen(true))}
          {open ? (
            <div role="menu">
              {props.actions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  disabled={item.attributes?.disabled}
                  onClick={() => {
                    setOpen(false);
                    props.onPressAction({ nativeEvent: { event: item.id } });
                  }}
                >
                  {item.title}
                </button>
              ))}
            </div>
          ) : null}
        </>
      );
    },
  };
});
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" as const }),
}));
vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { usesSplitView: false },
    togglePrimarySidebar: vi.fn(),
  }),
  useWorkspacePaneState: () => ({ sidebarToggleable: false }),
}));
vi.mock("./WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => null,
}));

import { WorkspaceDrawerProvider } from "./WorkspaceDrawerContext";
import { WorkspacePageBar } from "./WorkspacePageBar.android";

let activeContainer: HTMLDivElement | null = null;
let activeRoot: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (activeRoot) {
    act(() => {
      activeRoot?.unmount();
    });
    activeRoot = null;
  }
  activeContainer?.remove();
  activeContainer = null;
});

function renderBar(element: ReactElement) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  activeContainer = document.createElement("div");
  document.body.appendChild(activeContainer);
  activeRoot = createRoot(activeContainer);
  act(() => {
    activeRoot?.render(<WorkspaceDrawerProvider>{element}</WorkspaceDrawerProvider>);
  });
  return activeContainer;
}

describe("WorkspacePageBar (Android)", () => {
  it("renders a visible back button when onBack is explicitly provided", () => {
    const onBack = vi.fn();
    const container = renderBar(<WorkspacePageBar title="File Transfer" onBack={onBack} />);
    const backBtn = container.querySelector('[data-testid="workspace-page-back-button"]');
    expect(backBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="workspace-drawer-trigger"]')).toBeNull();
    act(() => {
      backBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("falls back to navigation.goBack when pushed on a stack without explicit onBack", () => {
    const goBack = vi.fn();
    const container = renderBar(
      <NavigationContext value={{ canGoBack: () => true, goBack } as never}>
        <WorkspacePageBar title="Discussion" />
      </NavigationContext>,
    );
    const backBtn = container.querySelector('[data-testid="workspace-page-back-button"]');
    expect(backBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="workspace-drawer-trigger"]')).toBeNull();
    act(() => {
      backBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it("keeps the drawer button on root screens that cannot go back", () => {
    const container = renderBar(
      <NavigationContext value={{ canGoBack: () => false, goBack: vi.fn() } as never}>
        <WorkspacePageBar title="Overview" />
      </NavigationContext>,
    );
    expect(container.querySelector('[data-testid="workspace-page-back-button"]')).toBeNull();
    expect(container.querySelector('[data-testid="workspace-drawer-trigger"]')).not.toBeNull();
  });

  it("runs toolbar actions and opens only the selected, enabled menu", () => {
    const refresh = vi.fn();
    const chooseFile = vi.fn();
    const deleteFile = vi.fn();
    const container = renderBar(
      <WorkspacePageBar
        title="File Transfer"
        actions={[{ accessibilityLabel: "Refresh", icon: "arrow.clockwise", onPress: refresh }]}
        menus={[
          {
            title: "Upload",
            icon: "square.and.arrow.up",
            items: [
              { id: "files", title: "Choose files", onPress: chooseFile },
              {
                id: "delete",
                title: "Delete",
                disabled: true,
                destructive: true,
                onPress: deleteFile,
              },
            ],
          },
          { title: "Offline upload", icon: "square.and.arrow.up", disabled: true, items: [] },
        ]}
      />,
    );

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Refresh"]')!.click());
    expect(refresh).toHaveBeenCalledOnce();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Offline upload"]')!.click());
    expect(container.querySelector('[role="menu"]')).toBeNull();

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Upload"]')!.click());
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent)).toEqual(["Choose files", "Delete"]);
    act(() => items[1]!.click());
    expect(deleteFile).not.toHaveBeenCalled();
    act(() => items[0]!.click());
    expect(chooseFile).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });
});
