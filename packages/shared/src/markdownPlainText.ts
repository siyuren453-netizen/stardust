import type { Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const assistantPreviewParser = unified().use(remarkParse).use(remarkGfm);

function previewNodeText(node: Root | RootContent): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value;
    case "image":
    case "imageReference":
      return node.alt ?? "";
    case "break":
      return " ";
    default:
      if (!("children" in node)) return "";
      return node.children
        .map(previewNodeText)
        .join(
          node.type === "root" ||
            node.type === "list" ||
            node.type === "listItem" ||
            node.type === "blockquote" ||
            node.type === "table" ||
            node.type === "tableRow"
            ? " "
            : "",
        );
  }
}

export function latestAssistantReplyText(
  history: ReadonlyArray<{
    readonly assistantReply?:
      | { readonly text: string; readonly updatedAt: string }
      | null
      | undefined;
  }>,
): string | null {
  let latest: { text: string; updatedAt: string } | null = null;
  for (const { assistantReply } of history) {
    if (!assistantReply || (latest && latest.updatedAt >= assistantReply.updatedAt)) continue;
    const text = previewNodeText(assistantPreviewParser.parse(assistantReply.text))
      .replace(/\s+/g, " ")
      .trim();
    if (text) latest = { text, updatedAt: assistantReply.updatedAt };
  }
  return latest?.text ?? null;
}

export function maskMarkdownCodeAndQuotes(markdown: string): string {
  let offset = 0;
  const parts: string[] = [];
  const visit = (node: Root | RootContent) => {
    if (node.type === "code" || node.type === "inlineCode" || node.type === "blockquote") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      parts.push(
        markdown.slice(offset, start),
        markdown.slice(start, end).replace(/[^\r\n]/g, " "),
      );
      offset = end;
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  };
  visit(assistantPreviewParser.parse(markdown));
  parts.push(markdown.slice(offset));
  return parts.join("");
}
