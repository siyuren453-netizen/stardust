import { expect, it, vi } from "vite-plus/test";

import heicUrl from "../../test/fixtures/images/photo.heic?url";
import { createComposerImageThumbnail, prepareImageForAttachment } from "./imageCompression";

it("handles unavailable workers when preparing a HEIC attachment", async () => {
  const NativeWorker = Worker;
  try {
    const fixture = await (await fetch(heicUrl)).blob();
    // Chromium needs the decoder's classic worker when it cannot decode HEIC natively.
    vi.stubGlobal("Worker", undefined);
    const unsupported = new File([fixture], "unsupported.heic", { type: "image/heic" });
    await expect(prepareImageForAttachment(unsupported, 10 * 1024 * 1024)).resolves.toEqual({
      ok: false,
      reason: "unreadable",
    });

    vi.stubGlobal(
      "Worker",
      class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          if (options?.type === "module") throw new Error("Module workers unavailable");
          super(url, options);
        }
      },
    );
    const source = new File([fixture], "photo.heic", { type: "image/heic" });
    const [attachment, thumbnail] = await Promise.all([
      prepareImageForAttachment(source, 10 * 1024 * 1024),
      createComposerImageThumbnail(source),
    ]);
    if (!attachment.ok) throw new Error(attachment.reason);
    expect(attachment.file.type).toBe("image/jpeg");
    expect(thumbnail).toMatch(/^data:image\/png;base64,/u);
  } finally {
    vi.unstubAllGlobals();
  }
});
