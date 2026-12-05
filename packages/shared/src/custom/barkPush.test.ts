import { expect, it } from "vite-plus/test";
import { normalizeAndValidateBarkUrl, maskBarkServerUrl } from "@t3tools/shared/custom/bark-push";
it.each([
  "ftp://example.test/key",
  "https://user:pass@example.test/key",
  "https://example.test/",
  "https://example.test/two words",
  "invalid",
])("rejects invalid push endpoints (%s)", (url) => {
  expect(normalizeAndValidateBarkUrl(url).ok).toBe(false);
  expect(maskBarkServerUrl(url)).toBe("");
});
it("masks short device keys and removes sensitive query and fragment values", () => {
  expect(normalizeAndValidateBarkUrl(" ")).toEqual({ ok: true, isEmpty: true, normalizedUrl: "" });
  expect(normalizeAndValidateBarkUrl(" https://example.test/longtoken/ ")).toMatchObject({
    normalizedUrl: "https://example.test/longtoken",
  });
  expect(maskBarkServerUrl("https://example.test/abc?token=private#private")).toBe(
    "https://example.test/****",
  );
  expect(maskBarkServerUrl("https://example.test/longtoken")).toBe(
    "https://example.test/lon****ken",
  );
});
