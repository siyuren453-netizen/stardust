import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentId } from "@t3tools/contracts";
import { parseFileTransferItem } from "./http.ts";
import {
  applyFileTransferCompletionToDropboxStates,
  doesFileTransferCompletionMatchHost,
  hostStateFor,
  resolveFileTransferHostKey,
  restoreTextDraftAfterFailedSend,
  shouldApplyTransferList,
  writeHostState,
} from "./state.ts";

describe("file transfer host state", () => {
  it("keeps late uploads and failed drafts with the host that started them", () => {
    const first = "first" as EnvironmentId;
    const second = "second" as EnvironmentId;
    const firstKey = resolveFileTransferHostKey(first)!;
    const secondKey = resolveFileTransferHostKey(second)!;
    const item = parseFileTransferItem({ id: "upload", kind: "file" })!;
    const lateUpload = {
      hostKey: firstKey,
      environmentId: first,
      addedDropboxItems: [{ item, version: 5 }],
    };

    const secondHost = {
      hostKey: secondKey,
      environmentId: second,
      version: 3,
      items: [],
      loaded: true,
      error: null,
      retentionDays: 7,
      maxFileBytes: 500,
    };
    const { nextByHost } = applyFileTransferCompletionToDropboxStates(
      { [secondKey]: secondHost },
      lateUpload,
      { fallbackRetentionDays: 7, fallbackMaxFileBytes: 500 },
    );
    expect(nextByHost[secondKey]).toBe(secondHost);
    expect(nextByHost[firstKey]?.items).toEqual([item]);
    expect(doesFileTransferCompletionMatchHost(lateUpload, secondKey, second)).toBe(false);
    expect(doesFileTransferCompletionMatchHost({ environmentId: first }, null, second)).toBe(false);

    const drafts = writeHostState(new Map([[secondKey, "new draft"]]), firstKey, "", (value) =>
      restoreTextDraftAfterFailedSend(value, "failed draft"),
    );
    expect(hostStateFor(drafts, secondKey, "")).toBe("new draft");
    expect(hostStateFor(drafts, firstKey, "")).toBe("failed draft");
  });

  it("applies a list refresh without overwriting an upload that completed during the request", () => {
    expect(shouldApplyTransferList(null, null, 3)).toBe(true);
    expect(shouldApplyTransferList(3, 4, 3)).toBe(false);
    expect(shouldApplyTransferList(3, 4, 4)).toBe(true);
    expect(shouldApplyTransferList(4, 4, 1)).toBe(true);
  });
});
