// Adapted from Orca. See the MIT license in ./orca-bots/LICENSE.
import { BOT_MEMORY_FENCE, botMemoryFenceOpeners } from "./orca-bots/bot-memory-fences.ts";

// SOUL.md: who a bot is. Seeded with a starter line the owner replaces; its first paragraph describes the bot.

export function starterSoul(name: string): string {
  return `# ${name}\n\nDescribe ${name} here: what it is for, how it talks, and what it must never do.\n`;
}

const STARTER_LINE =
  /^Describe .+ here: what it is for, how it talks, and what it must never do\.$/;

// Its paragraphs, each on one line.
const paragraphsOf = (soul: string): string[] =>
  soul
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);

/** The first paragraph that isn't a heading, or null while there is none or it is the starter line. */
export function soulDescription(soul: string): string | null {
  // The starter line keeps the name the bot was created with, so a renamed bot's is matched by shape.
  const paragraph = paragraphsOf(soul).find((entry) => !entry.startsWith("#"));
  return paragraph && !STARTER_LINE.test(paragraph) ? paragraph : null;
}

/** Lines of MEMORY.md a session loads at start; the rest stays on disk for the bot to read. */
const BOT_MEMORY_INDEX_LINE_CAP = 200;

export type BotMemoryFact = {
  /** Index into the file's lines, so an edit touches only this line. */
  line: number;
  /** `YYYY-MM-DD`, when the line starts with one. */
  date: string | null;
  text: string;
  /** Where Orca saw it come from; null for the owner's own and the owner's chat. */
  source: string | null;
};

const BOT_MEMORY_SOURCE_SEPARATOR = " · from: ";

const FACT_LINE = /^(\s*[-*]\s+)(.*)$/;
/** The how-to line a new bot's MEMORY.md starts with (bot-home.ts), not a fact. */
export const BOT_MEMORY_SEED_INTRO =
  "One line per fact, newest first. Longer notes go in memory/<topic>.md.";
// A heading needs a space after the hash. Issue references still count as facts.
const NOT_A_FACT = /^(?:#{1,6}(?:\s|$)|\||<!--|[\s*_=:-]+$)/;
const DATED_TEXT = /^(\d{4}-\d{2}-\d{2})(?:\s*[:\u2013\u2014-]\s*|\s+)(.*)$/;

function splitLines(text: string): { lines: string[]; eol: string } {
  return { lines: text.split(/\r?\n/), eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

/** The lines of MEMORY.md a session loads, and how many past the cap it leaves on disk. */
export function loadedBotMemoryLines(
  text: string,
  cap = BOT_MEMORY_INDEX_LINE_CAP,
): { lines: string[]; omitted: number } {
  const lines = text.trimEnd().split(/\r?\n/);
  return { lines: lines.slice(0, cap), omitted: Math.max(0, lines.length - cap) };
}

type FactParts = Omit<BotMemoryFact, "line">;

/** Each line's fact, or null: a line in a code fence is never one, whatever it looks like. */
function lineFacts(lines: readonly string[]): (FactParts | null)[] {
  const openers = botMemoryFenceOpeners(lines);
  // A fence's opener opens the place after it; its closer is in the place before it.
  return lines.map((raw, line) =>
    openers[line] === -1 && openers[line + 1] === -1 ? factParts(raw) : null,
  );
}

export function parseBotMemoryFacts(text: string): BotMemoryFact[] {
  const facts: BotMemoryFact[] = [];
  const { lines } = splitLines(text);
  const parts = lineFacts(lines);
  lines.forEach((_raw, line) => {
    const fact = parts[line];
    if (fact) {
      facts.push({ line, ...fact });
    }
  });
  return facts;
}

function factParts(raw: string): FactParts | null {
  // A list line, or any other line with words in it: every line of MEMORY.md is one fact.
  const plain = raw.trim();
  if (plain === BOT_MEMORY_SEED_INTRO || NOT_A_FACT.test(plain) || BOT_MEMORY_FENCE.test(plain)) {
    return null;
  }
  const listed = FACT_LINE.exec(raw);
  const body = listed ? listed[2]?.trim() : plain;
  if (!body) {
    return null;
  }
  const dated = DATED_TEXT.exec(body);
  const text = dated?.[2]?.trim() ?? body;
  const at = text.lastIndexOf(BOT_MEMORY_SOURCE_SEPARATOR);
  return {
    date: dated?.[1] ?? null,
    text: at > 0 ? text.slice(0, at).trim() : text,
    source: at > 0 ? text.slice(at + BOT_MEMORY_SOURCE_SEPARATOR.length).trim() || null : null,
  };
}

/** `text` without the lines stating `fact`, given as its words or as a whole line. */
export function dropBotMemoryFact(text: string, fact: string): { text: string; dropped: number } {
  const wanted = factParts(`- ${fact.trim().replace(/^[-*]\s+/, "")}`);
  const key = wanted ? factKey(wanted.text) : "";
  const { lines, eol } = splitLines(text);
  const facts = lineFacts(lines);
  const kept = lines.filter((_raw, index) => {
    const parts = facts[index];
    return key === "" || !parts || factKey(parts.text) !== key;
  });
  return { text: kept.join(eol), dropped: lines.length - kept.length };
}

function rawFactKey(raw: string): string | null {
  const fact = factParts(raw);
  return fact ? factKey(fact.text) : null;
}

/** A fact's identity: its text without Orca's mark, spacing aside. */
function factKey(text: string): string {
  return oneLine(text);
}

function defusedSeparators(text: string): string {
  const [first = "", ...rest] = text.split("·");
  const parts = [first];
  for (const piece of rest) {
    if (piece.trimStart().slice(0, 5).toLowerCase() === "from:") {
      parts[parts.length - 1] = parts.at(-1)?.trimEnd() ?? "";
      parts.push(` - ${piece.trimStart()}`);
    } else {
      parts.push(`·${piece}`);
    }
  }
  return parts.join("");
}

/** One fact is one line. */
function oneLine(fact: string): string {
  return fact.replace(/\s+/g, " ").trim();
}

/** Newest first: above the first fact, else at the end, or above a code fence the end is in. The
 *  text as it was when it already states the fact. */
export function addBotMemoryFact(text: string, fact: string, date: string): string {
  const next = oneLine(defusedSeparators(fact));
  if (next === "") {
    return text;
  }
  const { lines, eol } = splitLines(text);
  const line = `- ${date ? `${date} ` : ""}${next}`;
  const facts = lineFacts(lines);
  const key = rawFactKey(line);
  if (facts.some((parts) => parts !== null && factKey(parts.text) === key)) {
    return text;
  }
  // Above the first list line, so prose a file opens with stays first; with none, above a fence
  // left open to the end, where below it the line would read as code.
  const first = lines.findIndex((raw, index) => FACT_LINE.test(raw) && facts[index] !== null);
  const open = botMemoryFenceOpeners(lines)[lines.length] ?? -1;
  const at = first !== -1 ? first : open === -1 ? lines.length : open;
  if (at !== lines.length) {
    lines.splice(at, 0, line);
    return lines.join(eol);
  }
  const body = text.trimEnd();
  return `${body}${body === "" ? "" : `${eol}${eol}`}${line}${eol}`;
}

/** Local calendar date as `YYYY-MM-DD`. */
export function botMemoryDate(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
