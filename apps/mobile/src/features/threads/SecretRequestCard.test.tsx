import { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Clipboard from "expo-clipboard";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { SecretRequestCard } from "./SecretRequestCard";

type Children = { readonly children?: ReactNode };
type ButtonProps = Children & {
  readonly accessibilityLabel?: string;
  readonly label?: string;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
};

const { NativeButton } = vi.hoisted(() => ({
  NativeButton: (props: ButtonProps) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      onClick={props.onPress}
      disabled={props.disabled}
    >
      {props.label ?? props.children}
    </button>
  ),
}));

vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: NativeButton,
}));
vi.mock("expo-clipboard", () => ({ getStringAsync: vi.fn(), setStringAsync: vi.fn() }));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => undefined }));
vi.mock("../../state/server", () => ({
  serverEnvironment: { configValueAtom: () => null },
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => false }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: NativeButton }));
vi.mock("../../components/ui/Chip", () => ({ Chip: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../lib/clock", () => ({ useDeadlinePassed: () => false }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: Children & { readonly selectable?: boolean }) => (
    <span data-selectable={props.selectable}>{props.children}</span>
  ),
  AppTextInput: (props: {
    readonly accessibilityLabel?: string;
    readonly contextMenuHidden?: boolean;
    readonly onChangeText?: (text: string) => void;
    readonly value?: string;
  }) => (
    <input
      aria-label={props.accessibilityLabel}
      data-context-menu-hidden={props.contextMenuHidden}
      value={props.value}
      onChange={(event) => props.onChangeText?.(event.currentTarget.value)}
    />
  ),
}));

it("copies a link without text selection and pastes into the chosen secure field", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const link = "https://example.com/token";
  const pasted = "test-token";
  vi.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  vi.mocked(Clipboard.getStringAsync).mockResolvedValue(pasted);
  const threadId = ThreadId.make("thread");
  const itemId = TurnItemId.make("item");
  try {
    await act(() =>
      root.render(
        <SecretRequestCard
          environmentId={EnvironmentId.make("test")}
          iconColor="black"
          projectedItem={{
            position: 0,
            visibility: "local",
            sourceThreadId: threadId,
            sourceItemId: itemId,
            item: {
              type: "secret_request",
              id: itemId,
              threadId,
              runId: null,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 0,
              status: "waiting",
              title: null,
              startedAt: null,
              completedAt: null,
              updatedAt: DateTime.makeUnsafe(0),
              label: "Credentials",
              reason: "Get the token from your account.",
              url: link,
              fields: [
                { name: "name", label: "Account", secret: false },
                { name: "token", label: "Token" },
              ],
              secretStatus: "pending",
            },
          }}
        />,
      ),
    );

    expect(container.querySelector('[data-selectable="true"]')).toBeNull();
    await act(() =>
      container.querySelector<HTMLButtonElement>('button[aria-label="Copy link"]')!.click(),
    );
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(link);
    expect(container.querySelector('button[aria-label="Copied"]')).not.toBeNull();

    const pasteButtons = Array.from(container.querySelectorAll("button")).filter(
      (button) => button.textContent === "Paste",
    );
    expect(pasteButtons).toHaveLength(2);
    await act(() => pasteButtons[1]!.click());
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Account"]')?.value).toBe(
      "",
    );
    const token = container.querySelector<HTMLInputElement>('input[aria-label="Token"]');
    expect(token?.dataset.contextMenuHidden).toBe("true");
    expect(token?.value).toBe(pasted);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
