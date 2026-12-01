import type { ServerProvider } from "@t3tools/contracts";

/**
 * Built-in and common workflow slash commands recognized even when a Chinese / full-width
 * character immediately follows the ASCII command name without a space (e.g. `/boost帮我排查`).
 */
export const BUILTIN_SLASH_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "model",
  "side",
  "btw",
  "clear",
  "boost",
  "plan",
  "compact",
  "goal",
  "schedule",
  "browser",
  "grill-me",
  "teamwork",
  "learn",
  "swarm",
  "usage",
  "default",
]);

const ATTACHED_CJK_SLASH_TOKEN_PATTERN =
  /^\/([A-Za-z][A-Za-z0-9:_-]*)([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF01-\uFF60\u2014\u2018\u2019\u201C\u201D\u2026][\s\S]*)$/u;

export interface AttachedCjkSlashCommandMatch {
  readonly commandName: string;
  readonly trailing: string;
  /** Offset from the start of the token to the end of `/<commandName>`. */
  readonly commandEndOffset: number;
}

export function buildKnownSlashCommandNames(
  providerSlashCommands?: ServerProvider["slashCommands"],
  providerSkills?: ServerProvider["skills"],
): ReadonlySet<string> {
  if (
    (!providerSlashCommands || providerSlashCommands.length === 0) &&
    (!providerSkills || providerSkills.length === 0)
  ) {
    return BUILTIN_SLASH_COMMAND_NAMES;
  }
  const names = new Set<string>(BUILTIN_SLASH_COMMAND_NAMES);
  if (providerSlashCommands) {
    for (const command of providerSlashCommands) {
      const normalized = command.name.trim().replace(/^\/+/, "").toLowerCase();
      if (normalized) names.add(normalized);
    }
  }
  if (providerSkills) {
    for (const skill of providerSkills) {
      const normalized = skill.name.trim().toLowerCase();
      if (normalized) {
        names.add(normalized);
        names.add(`skill:${normalized}`);
      }
    }
  }
  return names;
}

/**
 * Splits a slash token such as `/boost帮我优化` or `/plan：先给方案` into the known ASCII
 * command name and the immediately following CJK / full-width text. Returns null for unknown
 * command prefixes or paths containing another slash.
 */
export function splitAttachedCjkSlashCommand(
  token: string,
  knownCommandNames: ReadonlySet<string> = BUILTIN_SLASH_COMMAND_NAMES,
): AttachedCjkSlashCommandMatch | null {
  const match = ATTACHED_CJK_SLASH_TOKEN_PATTERN.exec(token);
  if (!match) return null;
  const commandName = match[1]!;
  const trailing = match[2]!;
  if (!knownCommandNames.has(commandName.toLowerCase())) {
    return null;
  }
  return {
    commandName,
    trailing,
    commandEndOffset: 1 + commandName.length,
  };
}

/**
 * Normalizes a leading known slash command immediately followed by CJK / full-width punctuation
 * (e.g. `/boost帮我优化` -> `/boost 帮我优化`, `/side，这个问题` -> `/side ，这个问题`,
 * `/plan\u3000先规划` -> `/plan 先规划`) so local command parsers and providers parse it reliably.
 */
export function normalizeAttachedCjkSlashCommandPrompt(
  prompt: string,
  knownCommandNames: ReadonlySet<string> = BUILTIN_SLASH_COMMAND_NAMES,
): string {
  const leadingWhitespaceMatch = /^(\s*)([\s\S]*)$/.exec(prompt);
  if (!leadingWhitespaceMatch) return prompt;
  const leadingWhitespace = leadingWhitespaceMatch[1] ?? "";
  const body = leadingWhitespaceMatch[2] ?? "";
  if (!body.startsWith("/")) return prompt;

  const firstWhitespaceIndex = body.search(/[ \t\r\n]/);
  const firstToken = firstWhitespaceIndex === -1 ? body : body.slice(0, firstWhitespaceIndex);
  const afterToken = firstWhitespaceIndex === -1 ? "" : body.slice(firstWhitespaceIndex);
  if (/[/\\]/.test(firstToken.slice(1))) return prompt;

  const matched = splitAttachedCjkSlashCommand(firstToken, knownCommandNames);
  if (!matched) return prompt;

  const normalizedTrailing = matched.trailing.replace(/^\u3000+/, "");
  return `${leadingWhitespace}/${matched.commandName} ${normalizedTrailing}${afterToken}`;
}
