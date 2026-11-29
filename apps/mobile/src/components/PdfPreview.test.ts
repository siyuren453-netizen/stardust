import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const stateHarness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  reset() {
    this.slots.length = 0;
    this.cursor = 0;
  },
  beginRender() {
    this.cursor = 0;
  },
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      const index = stateHarness.cursor++;
      if (index >= stateHarness.slots.length) {
        stateHarness.slots.push(typeof initial === "function" ? (initial as () => T)() : initial);
      }
      const setState = (next: T | ((previous: T) => T)) => {
        const previous = stateHarness.slots[index] as T;
        stateHarness.slots[index] =
          typeof next === "function" ? (next as (value: T) => T)(previous) : next;
      };
      return [stateHarness.slots[index] as T, setState] as const;
    },
  };
});

vi.mock("gt-react-native", () => ({
  useGT: () => (template: string, params?: Record<string, unknown>) =>
    params
      ? template.replace(/\{(\w+)\}/g, (_match, key: string) => String(params[key] ?? ""))
      : template,
}));

vi.mock("react-native", () => ({
  View: "View",
}));

vi.mock("react-native-webview", () => ({
  WebView: "WebView",
}));

vi.mock("../features/files/FilePreviewFeedback", () => ({
  FilePreviewLoading: "FilePreviewLoading",
  FilePreviewNotice: "FilePreviewNotice",
}));

vi.mock("../lib/webViewDecelerationRate", () => ({
  webViewDecelerationRate: "normal",
}));

vi.mock("./ui/ControlPill", () => ({
  ControlPill: "ControlPill",
}));

import { PdfPreview } from "./PdfPreview";

type ElementLike = ReactElement<Record<string, unknown>>;

function findElement(node: unknown, type: string): ElementLike | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, type);
      if (found !== null) return found;
    }
    return null;
  }
  if (typeof node !== "object" || node === null || !("type" in node)) return null;
  const element = node as ElementLike;
  if (element.type === type) return element;
  return findElement(element.props?.children, type);
}

function requireElement(node: unknown, type: string): ElementLike {
  const found = findElement(node, type);
  if (found === null) {
    throw new Error(`Expected element of type ${type}`);
  }
  return found;
}

function renderPdfPreview(uri: string) {
  stateHarness.beginRender();
  return PdfPreview({ uri });
}

describe("PdfPreview (iOS)", () => {
  beforeEach(() => {
    stateHarness.reset();
  });

  it("retries WebView loading after network, HTTP, and WebContent process errors", () => {
    const uri = "https://example.test/report.pdf";
    const initialTree = renderPdfPreview(uri);
    const initialWebView = requireElement(initialTree, "WebView");
    expect(initialWebView.key).toBe(`${uri}:0`);
    expect(findElement(initialTree, "FilePreviewNotice")).toBeNull();

    (initialWebView.props.onError as (event: { nativeEvent: { description: string } }) => void)({
      nativeEvent: { description: "The Internet connection appears to be offline." },
    });

    const networkErrorTree = renderPdfPreview(uri);
    expect(findElement(networkErrorTree, "WebView")).toBeNull();
    const notice = requireElement(networkErrorTree, "FilePreviewNotice");
    expect(notice.props.title).toBe("Could not load PDF");
    expect(notice.props.children).toBe("The Internet connection appears to be offline.");
    const retryPill = requireElement(networkErrorTree, "ControlPill");
    expect(retryPill.props.label).toBe("Try again");
    expect(retryPill.props.variant).toBe("pill");

    (retryPill.props.onPress as () => void)();

    const retryTree = renderPdfPreview(uri);
    const retriedWebView = requireElement(retryTree, "WebView");
    expect(retriedWebView.key).toBe(`${uri}:1`);
    expect(findElement(retryTree, "FilePreviewNotice")).toBeNull();

    (retriedWebView.props.onHttpError as (event: { nativeEvent: { statusCode: number } }) => void)({
      nativeEvent: { statusCode: 503 },
    });
    const httpErrorTree = renderPdfPreview(uri);
    expect(requireElement(httpErrorTree, "FilePreviewNotice").props.children).toBe(
      "The server returned HTTP 503.",
    );
    (requireElement(httpErrorTree, "ControlPill").props.onPress as () => void)();

    const secondRetryWebView = requireElement(renderPdfPreview(uri), "WebView");
    expect(secondRetryWebView.key).toBe(`${uri}:2`);

    (secondRetryWebView.props.onContentProcessDidTerminate as () => void)();
    const terminatedTree = renderPdfPreview(uri);
    expect(requireElement(terminatedTree, "FilePreviewNotice").props.children).toBe(
      "The PDF could not be loaded.",
    );
    (requireElement(terminatedTree, "ControlPill").props.onPress as () => void)();
    expect(requireElement(renderPdfPreview(uri), "WebView").key).toBe(`${uri}:3`);
  });

  it("clears a prior URI failure automatically when the URI changes", () => {
    const firstUri = "https://example.test/first.pdf";
    const secondUri = "https://example.test/second.pdf";

    const firstWebView = requireElement(renderPdfPreview(firstUri), "WebView");
    (firstWebView.props.onError as (event: { nativeEvent: { description: string } }) => void)({
      nativeEvent: { description: "Transient drop" },
    });
    expect(findElement(renderPdfPreview(firstUri), "FilePreviewNotice")).not.toBeNull();

    const nextTree = renderPdfPreview(secondUri);
    expect(findElement(nextTree, "FilePreviewNotice")).toBeNull();
    expect(requireElement(nextTree, "WebView").key).toBe(`${secondUri}:0`);
  });
});
