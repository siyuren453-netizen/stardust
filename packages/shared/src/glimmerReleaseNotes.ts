export interface GlimmerReleaseNoteSection {
  readonly heading: string;
  readonly items: ReadonlyArray<string>;
}

export interface GlimmerReleaseNoteEntry {
  readonly version: string;
  readonly date: string;
  readonly sections: ReadonlyArray<GlimmerReleaseNoteSection>;
}

export interface GlimmerReleaseNotesManifest {
  readonly entries: ReadonlyArray<GlimmerReleaseNoteEntry>;
}

export interface GlimmerReleaseNoteInlinePart {
  readonly kind: "text" | "code";
  readonly value: string;
  readonly offset: number;
}

const DEFAULT_MAX_ENTRIES = 12;
const DEFAULT_MAX_PENDING_ENTRIES = 5;
const VERSION_PATTERN = /^v?([1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ENTRY_HEADING_PATTERN =
  /^##[ \t]+v([1-9]\d*\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))[ \t]*[\uFF08(](\d{4}-\d{2}-\d{2})[\uFF09)][ \t]*$/;
const SECTION_HEADING_PATTERN = /^###[ \t]+(.+?)[ \t]*$/;
const BULLET_LINE_PATTERN = /^[-*][ \t]+(.+?)[ \t]*$/;
const CONTINUATION_LINE_PATTERN = /^(?: {2,}|\t+)(.+?)[ \t]*$/;
const HORIZONTAL_RULE_PATTERN = /^---+[ \t]*$/;
const FULLWIDTH_COLON = "\uFF1A";

function parseGlimmerVersion(
  version: string | null | undefined,
): readonly [number, number, number] | null {
  if (typeof version !== "string") return null;
  const match = VERSION_PATTERN.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function normalizeGlimmerVersion(version: string | null | undefined): string | null {
  const parsed = parseGlimmerVersion(version);
  return parsed ? `${parsed[0]}.${parsed[1]}.${parsed[2]}` : null;
}

export function compareGlimmerVersions(left: string, right: string): number {
  const a = parseGlimmerVersion(left);
  const b = parseGlimmerVersion(right);
  if (!a || !b) return 0;
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

export function parseGlimmerChangelog(
  markdown: string,
  options?: { readonly maxEntries?: number },
): ReadonlyArray<GlimmerReleaseNoteEntry> {
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const entries: GlimmerReleaseNoteEntry[] = [];
  let currentVersion: string | null = null;
  let currentDate = "";
  let currentSections: Array<{ heading: string; items: string[] }> = [];
  let currentSection: { heading: string; items: string[] } | null = null;

  const flushEntry = () => {
    if (!currentVersion) return;
    const sections = currentSections
      .filter((section) => section.items.length > 0)
      .map((section) => ({ heading: section.heading, items: [...section.items] }));
    if (sections.length > 0) {
      entries.push({
        version: currentVersion,
        date: currentDate,
        sections,
      });
    }
    currentVersion = null;
    currentDate = "";
    currentSections = [];
    currentSection = null;
  };

  for (const rawLine of markdown.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || HORIZONTAL_RULE_PATTERN.test(trimmed)) {
      continue;
    }

    const entryMatch = ENTRY_HEADING_PATTERN.exec(trimmed);
    if (entryMatch) {
      flushEntry();
      if (entries.length >= maxEntries) break;
      currentVersion = entryMatch[1]!;
      currentDate = entryMatch[2]!;
      continue;
    }

    if (!currentVersion) continue;

    if (trimmed.startsWith("## ")) {
      flushEntry();
      if (entries.length >= maxEntries) break;
      continue;
    }

    const sectionMatch = SECTION_HEADING_PATTERN.exec(trimmed);
    if (sectionMatch) {
      currentSection = { heading: sectionMatch[1]!.trim(), items: [] };
      currentSections.push(currentSection);
      continue;
    }

    const bulletMatch = BULLET_LINE_PATTERN.exec(trimmed);
    if (bulletMatch) {
      if (!currentSection) {
        currentSection = { heading: "", items: [] };
        currentSections.push(currentSection);
      }
      currentSection.items.push(bulletMatch[1]!.trim());
      continue;
    }

    const continuationMatch = CONTINUATION_LINE_PATTERN.exec(rawLine);
    if (continuationMatch && currentSection && currentSection.items.length > 0) {
      const lastIndex = currentSection.items.length - 1;
      currentSection.items[lastIndex] =
        `${currentSection.items[lastIndex]} ${continuationMatch[1]!.trim()}`;
    }
  }

  if (entries.length < maxEntries) {
    flushEntry();
  }

  return entries;
}

export function resolvePendingGlimmerReleaseNotes(input: {
  readonly currentVersion: string | null | undefined;
  readonly lastSeenVersion: string | null | undefined;
  readonly entries: ReadonlyArray<GlimmerReleaseNoteEntry>;
  readonly maxPendingEntries?: number;
}): ReadonlyArray<GlimmerReleaseNoteEntry> {
  const current = normalizeGlimmerVersion(input.currentVersion);
  if (!current) return [];
  const lastSeen = normalizeGlimmerVersion(input.lastSeenVersion);
  if (lastSeen !== null && compareGlimmerVersions(current, lastSeen) <= 0) {
    return [];
  }

  const maxPendingEntries = input.maxPendingEntries ?? DEFAULT_MAX_PENDING_ENTRIES;
  const eligible = input.entries.filter(
    (entry) => compareGlimmerVersions(entry.version, current) <= 0,
  );

  if (lastSeen === null) {
    const exact = eligible.find((entry) => compareGlimmerVersions(entry.version, current) === 0);
    return exact ? [exact] : [];
  }

  return eligible
    .filter((entry) => compareGlimmerVersions(entry.version, lastSeen) > 0)
    .slice(0, maxPendingEntries);
}

export function resolveVisibleGlimmerReleaseNotes(input: {
  readonly currentVersion: string | null | undefined;
  readonly entries: ReadonlyArray<GlimmerReleaseNoteEntry>;
}): ReadonlyArray<GlimmerReleaseNoteEntry> {
  const current = normalizeGlimmerVersion(input.currentVersion);
  if (!current) return input.entries;
  const upToCurrent = input.entries.filter(
    (entry) => compareGlimmerVersions(entry.version, current) <= 0,
  );
  return upToCurrent.length > 0 ? upToCurrent : input.entries;
}

export function splitGlimmerReleaseNoteLead(item: string): {
  readonly lead: string | null;
  readonly body: string;
} {
  let inCode = false;
  for (let index = 0; index < item.length; index += 1) {
    const ch = item[index];
    if (ch === "`") {
      inCode = !inCode;
      continue;
    }
    if (!inCode && ch === FULLWIDTH_COLON) {
      if (index >= 2 && index <= 36) {
        const lead = item.slice(0, index).trim();
        const body = item.slice(index + 1).trim();
        if (lead.length > 0 && body.length > 0) {
          return { lead, body };
        }
      }
      break;
    }
  }
  return { lead: null, body: item };
}

export function tokenizeGlimmerReleaseNoteInline(
  text: string,
): ReadonlyArray<GlimmerReleaseNoteInlinePart> {
  const parts: GlimmerReleaseNoteInlinePart[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("`", cursor);
    if (start === -1) {
      parts.push({ kind: "text", value: text.slice(cursor), offset: cursor });
      break;
    }
    const end = text.indexOf("`", start + 1);
    if (end === -1) {
      parts.push({ kind: "text", value: text.slice(cursor), offset: cursor });
      break;
    }
    if (start > cursor) {
      parts.push({ kind: "text", value: text.slice(cursor, start), offset: cursor });
    }
    const code = text.slice(start + 1, end);
    if (code.length > 0) {
      parts.push({ kind: "code", value: code, offset: start });
    }
    cursor = end + 1;
  }
  return parts.length > 0 ? parts : [{ kind: "text", value: text, offset: 0 }];
}

export function decodeGlimmerReleaseNotesManifest(raw: unknown): GlimmerReleaseNotesManifest {
  if (!raw || typeof raw !== "object" || !("entries" in raw)) {
    return { entries: [] };
  }
  const rawEntries = (raw as { readonly entries?: unknown }).entries;
  if (!Array.isArray(rawEntries)) {
    return { entries: [] };
  }
  const entries: GlimmerReleaseNoteEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    const version = normalizeGlimmerVersion(
      typeof candidate.version === "string" ? candidate.version : null,
    );
    const date = typeof candidate.date === "string" ? candidate.date.trim() : "";
    if (!version || !Array.isArray(candidate.sections)) continue;
    const sections: GlimmerReleaseNoteSection[] = [];
    for (const rawSection of candidate.sections) {
      if (!rawSection || typeof rawSection !== "object") continue;
      const section = rawSection as Record<string, unknown>;
      const heading = typeof section.heading === "string" ? section.heading.trim() : "";
      if (!Array.isArray(section.items)) continue;
      const items = section.items.filter(
        (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
      );
      if (items.length > 0) {
        sections.push({ heading, items });
      }
    }
    if (sections.length > 0) {
      entries.push({ version, date, sections });
    }
  }
  return { entries };
}
