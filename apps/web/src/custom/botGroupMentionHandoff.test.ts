import { describe, expect, it } from "vite-plus/test";
import { groupMentionMatches, resolveGroupHandoffTargets } from "./botGroupMentionHandoff";

const members = [
  { id: "a", name: "Architect", handle: "architect" },
  { id: "b", name: "Architect Claude", handle: "claude" },
  { id: "c", name: "代码审查", handle: "review", muted: true },
  { id: "d", name: "Tester", handle: "test" },
];

describe("Bot group handoffs", () => {
  it("matches only prose mentions and prefers the longest name", () => {
    const text = [
      "- ```ts",
      "  @architect",
      "  ```",
      "",
      "~~~md",
      "@architect",
      "~~~",
      "",
      "> @architect",
      "lazy quoted context @architect",
      "",
      "Example: ``@`architect` @architect`` and contact@example.com.",
      "Please ask @Architect Claude, then @代码审查。",
    ].join("\n");

    expect(groupMentionMatches(text, members).map(({ member }) => member.id)).toEqual(["b", "c"]);
  });

  it("stops at the depth limit and skips visited, muted, and failed members", () => {
    const text = "@architect @review @test @claude @claude";
    const visited = new Set(["a"]);
    const failed = new Set(["d"]);
    expect(
      resolveGroupHandoffTargets(text, members, visited, failed, 3).map(({ id }) => id),
    ).toEqual(["b"]);
    expect(resolveGroupHandoffTargets(text, members, visited, failed, 4)).toEqual([]);
  });
});
