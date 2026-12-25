import { formatModelChoiceLabel } from "@t3tools/shared/model";
const UPPERCASE_WORDS = new Set(["gpt", "glm", "api", "ai"]);

function formatWord(word: string): string {
  const lower = word.toLowerCase();
  if (UPPERCASE_WORDS.has(lower)) return lower.toUpperCase();
  if (/^\d/.test(word)) return word;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Turns a raw model slug into a readable name when the provider catalog has no display name,
 * e.g. `gemini-4-neon` → `Gemini 4 Neon`, `claude-opus-5-5` → `Claude Opus 5.5`.
 */
export function humanizeModelSlug(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const slug = raw.trim().split("/").at(-1)?.trim() ?? "";
  if (slug.length === 0) return null;
  const claude = /^claude[-_](opus|sonnet)[-_]5[-_.]6(?:[-_]\d{8})?$/i.exec(slug);
  if (claude) return `Claude ${formatWord(claude[1]!)} 5.6`;
  if (/\s/.test(slug) || /[A-Z]/.test(slug)) return slug;

  const words: string[] = [];
  for (const part of slug.split(/[-_]+/).filter((segment) => segment.length > 0)) {
    const previous = words.at(-1);
    if (previous !== undefined && /^\d+$/.test(part) && /^\d+$/.test(previous)) {
      words[words.length - 1] = `${previous}.${part}`;
      continue;
    }
    words.push(part);
  }
  return words.map(formatWord).join(" ");
}

export function threadModelName(slug: string): string {
  return formatModelChoiceLabel(humanizeModelSlug(slug) ?? slug);
}
