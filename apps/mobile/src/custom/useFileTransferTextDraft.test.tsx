import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { useFileTransferHostState, useFileTransferTextDraft } from "./useFileTransferTextDraft";

it("restores only the sending host's draft and preserves new text typed during sends", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let current!: ReturnType<typeof useFileTransferTextDraft> & {
    feedback: string | null;
    setFeedback: (message: string | null) => void;
  };
  function Draft({ host }: { host: string }) {
    const draft = useFileTransferTextDraft(host);
    const [feedback, setFeedback] = useFileTransferHostState<string | null>(host, null);
    useLayoutEffect(() => {
      current = { ...draft, feedback, setFeedback };
    }, [draft, feedback, setFeedback]);
    return null;
  }
  const select = (host: string) => act(() => root.render(<Draft host={host} />));
  try {
    await select("a");
    await act(() => current.setTextDraft("A 的初稿"));
    const firstSend = current;
    await act(() => {
      expect(firstSend.beginSend()).toBe("A 的初稿");
      expect(firstSend.beginSend()).toBeNull();
    });

    await select("b");
    expect(current.sendingText).toBe(false);
    expect(current.textDraft).toBe("");
    await act(() => current.setTextDraft("B 的新文字"));
    const secondSend = current;
    await act(() => {
      expect(secondSend.beginSend()).toBe("B 的新文字");
    });
    await act(() => {
      firstSend.finishSend("A 的初稿");
      firstSend.setFeedback("A 发送失败");
    });
    expect(current.sendingText).toBe(true);
    expect(current.textDraft).toBe("");
    expect(current.feedback).toBeNull();

    await select("a");
    expect(current.sendingText).toBe(false);
    expect(current.textDraft).toBe("A 的初稿");
    expect(current.feedback).toBe("A 发送失败");
    const retry = current;
    await act(() => {
      expect(retry.beginSend()).toBe("A 的初稿");
    });
    await act(() => current.setTextDraft("A 同时输入的新文字"));
    await act(() => retry.finishSend("A 的初稿"));
    await act(() => secondSend.finishSend(null));
    expect(current.textDraft).toBe("A 同时输入的新文字");

    await select("b");
    expect(current.sendingText).toBe(false);
    expect(current.textDraft).toBe("");
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
