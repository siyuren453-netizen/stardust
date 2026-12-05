import { expect, it } from "vite-plus/test";
import {
  parseFileTransferClearCount,
  formatFileTransferSize,
  formatFileTransferExpiry,
} from "@t3tools/shared/custom/file-transfer";
it("decodes old and new clear results including zero", () => {
  expect(parseFileTransferClearCount({ removedCount: 0, deletedCount: 7 })).toBe(0);
  expect(parseFileTransferClearCount({ removedCount: -1, deletedCount: 7 })).toBe(7);
  expect(parseFileTransferClearCount({ deletedCount: 0.5 })).toBeNull();
  expect(parseFileTransferClearCount(null)).toBeNull();
});
it("formats size and expiry across boundaries", () => {
  expect(formatFileTransferSize(Number.NaN)).toBe("0 B");
  expect(formatFileTransferSize(1536)).toBe("1.5 KB");
  expect(formatFileTransferExpiry("invalid", 0)).toBe("");
  expect(formatFileTransferExpiry("1970-01-01T00:00:00.000Z", 0)).toBe("已过期");
  expect(formatFileTransferExpiry("1970-01-01T01:00:00.000Z", 0)).toBe("剩余 1 小时");
});
