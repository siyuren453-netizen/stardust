import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-sqlite/kv-store", () => ({
  default: {
    getItemSync: vi.fn(() => null),
    setItemSync: vi.fn(),
  },
}));

import { decodeDiscussionRoomsJson } from "./room-store";

describe("discussion room store decoding", () => {
  it("falls back to an empty list and logs a warning on malformed or schema-invalid persisted JSON", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      expect(decodeDiscussionRoomsJson(null)).toEqual([]);
      expect(decodeDiscussionRoomsJson("{corrupted-json")).toEqual([]);
      expect(decodeDiscussionRoomsJson(JSON.stringify([{ broken: true }]))).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(2);

      const valid = [
        {
          id: "room-1",
          title: "Architecture review",
          members: [{ assistantId: "a-1", threadId: "t-1", name: "Architect" }],
          rounds: [],
        },
      ];
      expect(decodeDiscussionRoomsJson(JSON.stringify(valid))).toEqual(valid);
    } finally {
      warn.mockRestore();
    }
  });
});
