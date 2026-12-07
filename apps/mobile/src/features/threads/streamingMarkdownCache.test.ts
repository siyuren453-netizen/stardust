import { describe, expect, it } from "vite-plus/test";

import { createStreamingMarkdownCache, splitStreamingMarkdown } from "./streamingMarkdownCache";

describe("streamingMarkdownCache", () => {
  it("freezes completed prefix paragraphs and preserves chunk references as the tail grows", () => {
    const cache = createStreamingMarkdownCache();
    const paragraphA = `${"First completed paragraph explaining architecture. ".repeat(8)}\n\n`;
    const paragraphB = `${"Second completed paragraph with details. ".repeat(8)}\n\n`;
    const tailStartText = "Third paragraph currently streaming";

    const first = cache.split("seg-0", `${paragraphA}${tailStartText}`, { minChunkChars: 120 });
    expect(first.stableChunks).toHaveLength(1);
    expect(first.stableChunks[0]?.markdown).toBe(paragraphA.trimEnd());
    expect(first.tail).toBe(tailStartText);

    const grown = cache.split("seg-0", `${paragraphA}${tailStartText} more tokens arriving`, {
      minChunkChars: 120,
    });
    expect(grown.stableChunks).toBe(first.stableChunks);
    expect(grown.stableChunks[0]).toBe(first.stableChunks[0]);
    expect(grown.tail).toBe(`${tailStartText} more tokens arriving`);

    const secondFreeze = cache.split("seg-0", `${paragraphA}${paragraphB}Fourth paragraph starts`, {
      minChunkChars: 120,
    });
    expect(secondFreeze.stableChunks).toHaveLength(2);
    expect(secondFreeze.stableChunks[0]).toBe(first.stableChunks[0]);
    expect(secondFreeze.stableChunks[1]?.markdown).toBe(paragraphB.trimEnd());
    expect(secondFreeze.tail).toBe("Fourth paragraph starts");
  });

  it("never splits inside an unclosed fenced code block even across blank lines", () => {
    const code = [
      "```ts",
      "const a = 1;".repeat(20),
      "",
      "const b = 2;".repeat(20),
      "",
      "const c = 3;",
    ].join("\n");

    const split = splitStreamingMarkdown(code, null, { minChunkChars: 80 });
    expect(split.stableChunks).toHaveLength(0);
    expect(split.tail).toBe(code);

    const closedAndFollowed = `${code}\n\`\`\`\n\nNext paragraph starts cleanly.`;
    const afterClose = splitStreamingMarkdown(closedAndFollowed, split, { minChunkChars: 80 });
    expect(afterClose.stableChunks).toHaveLength(1);
    expect(afterClose.stableChunks[0]?.markdown).toBe(`${code}\n\`\`\``);
    expect(afterClose.tail).toBe("Next paragraph starts cleanly.");
  });

  it("keeps multi-paragraph ordered lists and blockquotes together without splitting", () => {
    const ordered = [
      `1. ${"First ordered list item with enough text to exceed threshold. ".repeat(4)}`,
      "",
      `2. ${"Second ordered list item continuing the list. ".repeat(4)}`,
      "",
      "Summary paragraph after the list.",
    ].join("\n");

    const split = splitStreamingMarkdown(ordered, null, { minChunkChars: 100 });
    expect(split.stableChunks).toHaveLength(1);
    expect(split.stableChunks[0]?.markdown).toContain("1. First ordered");
    expect(split.stableChunks[0]?.markdown).toContain("2. Second ordered");
    expect(split.tail).toBe("Summary paragraph after the list.");

    const blockquote = [
      `> ${"Quoted first paragraph with lots of content. ".repeat(4)}`,
      "",
      "> Continuation quote paragraph",
    ].join("\n");
    const quoteSplit = splitStreamingMarkdown(blockquote, null, { minChunkChars: 80 });
    expect(quoteSplit.stableChunks).toHaveLength(0);
  });

  it("never splits inside unclosed display math or HTML blocks and resets cleanly on prefix edits", () => {
    const math = `$$\n${"x + y = z ".repeat(30)}\n\n${"a + b = c".repeat(10)}`;
    expect(splitStreamingMarkdown(math, null, { minChunkChars: 80 }).stableChunks).toHaveLength(0);

    const html = `<details>\n<summary>Info</summary>\n\n${"Inside details ".repeat(20)}\n\nStill open`;
    expect(splitStreamingMarkdown(html, null, { minChunkChars: 80 }).stableChunks).toHaveLength(0);

    const cache = createStreamingMarkdownCache();
    const initial = cache.split("seg-0", `${"Original prefix content. ".repeat(10)}\n\nNext para`, {
      minChunkChars: 80,
    });
    expect(initial.stableChunks).toHaveLength(1);

    const rewritten = cache.split(
      "seg-0",
      `${"Rewritten prefix content. ".repeat(10)}\n\nTail text`,
      {
        minChunkChars: 80,
      },
    );
    expect(rewritten.stableChunks).toHaveLength(1);
    expect(rewritten.stableChunks[0]?.markdown).toContain("Rewritten prefix");
    expect(rewritten.tail).toBe("Tail text");
  });

  it("respects maxStableChunks cap and waits on ambiguous incomplete trailing lines", () => {
    const ambiguous = `${"Paragraph long enough to split cleanly. ".repeat(6)}\n\n---`;
    const ambiguousSplit = splitStreamingMarkdown(ambiguous, null, { minChunkChars: 80 });
    expect(ambiguousSplit.stableChunks).toHaveLength(0);

    const multi = [
      "Paragraph one content. ".repeat(6),
      "Paragraph two content. ".repeat(6),
      "Paragraph three content. ".repeat(6),
      "Tail paragraph content.",
    ].join("\n\n");
    const capped = splitStreamingMarkdown(multi, null, {
      minChunkChars: 60,
      maxStableChunks: 1,
    });
    expect(capped.stableChunks).toHaveLength(1);
    expect(capped.tail).toContain("Paragraph two");
    expect(capped.tail).toContain("Tail paragraph");
  });
});
