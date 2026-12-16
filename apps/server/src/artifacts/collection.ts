// @effect-diagnostics nodeBuiltinImport:off - pure platform path parsing, shared by the collector tests.
import * as NodePath from "node:path";
import type { ChatAttachment, WallArtifact } from "@t3tools/contracts";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import { resolveAttachmentPath, resolveAttachmentPathById } from "../attachmentStore.ts";

export interface ArtifactRecord {
  threadId: string;
  cwd: string;
  createdAt: string;
  payload: Record<string, unknown>;
}
export interface ReferenceCandidate extends ArtifactCandidate {
  reference: string;
  cwd: string;
}
export interface ExtractedThreadArtifactHints {
  readonly candidates: readonly ReferenceCandidate[];
  readonly cwds: readonly { readonly threadId: string; readonly cwd: string }[];
  readonly commandDirectories: readonly { readonly threadId: string; readonly directory: string }[];
}
export interface ArtifactCandidate {
  threadId: string;
  path: string;
  name: string;
  source: WallArtifact["source"];
  createdAt: string;
}
const EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "html",
  "pdf",
  "pptx",
  "mp4",
  "mov",
  "m4v",
  "webm",
  "md",
  "docx",
  "xlsx",
  "csv",
  "txt",
  "apk",
  "ipa",
  "exe",
]);
const VIDEO_MIME_TYPES: Readonly<Record<string, string>> = {
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  webm: "video/webm",
};
export function artifactVideoMimeType(extension: string): string | undefined {
  return VIDEO_MIME_TYPES[extension];
}
export function artifactKind(extension: string): WallArtifact["kind"] {
  return ["png", "jpg", "jpeg", "webp", "gif"].includes(extension)
    ? "image"
    : extension in VIDEO_MIME_TYPES
      ? "video"
      : extension === "html"
        ? "page"
        : "document";
}
const WINDOWS_DRIVE_PATH = /^[a-z]:[/\\]/i;
const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** Linux's PATH_MAX; macOS and Windows stop well short of it. */
const MAX_ARTIFACT_PATH_LENGTH = 4096;
/** NAME_MAX on APFS, ext4 and NTFS. */
const MAX_ARTIFACT_NAME_LENGTH = 255;

/**
 * A quoted command can hold megabytes of inline base64 ending in ".png". No filesystem stores a
 * path that long, and walking its thousands of "/" one directory at a time exhausts the heap.
 */
export function plausibleArtifactPath(path: string): boolean {
  if (path.length > MAX_ARTIFACT_PATH_LENGTH) return false;
  let segment = 0;
  for (let index = 0; index < path.length; index++) {
    const code = path.charCodeAt(index);
    segment = code === 47 || code === 92 ? 0 : segment + 1;
    if (segment > MAX_ARTIFACT_NAME_LENGTH) return false;
  }
  return true;
}

function artifactPathModule(...paths: string[]) {
  if (paths.some((path) => WINDOWS_DRIVE_PATH.test(path) || path.startsWith("\\\\")))
    return NodePath.win32;
  return paths.some((path) => path.startsWith("/")) ? NodePath.posix : NodePath;
}

export function excludedArtifactPath(path: string, extraRoots: readonly string[] = []): boolean {
  const windows = WINDOWS_DRIVE_PATH.test(path) || path.startsWith("\\\\");
  const slashPath = windows ? path.replaceAll("\\", "/") : path;
  const comparisonPath = windows ? slashPath.toLowerCase() : slashPath;
  return (
    /(?:^|\/)(?:node_modules|\.git|\.cache|caches?|browser-artifacts)(?:\/|$)/i.test(slashPath) ||
    slashPath === "/tmp" ||
    slashPath.startsWith("/tmp/") ||
    slashPath === "/private/tmp" ||
    slashPath.startsWith("/private/tmp/") ||
    extraRoots.some((root) => {
      const comparisonRoot = windows ? root.replaceAll("\\", "/").toLowerCase() : root;
      return (
        comparisonPath === comparisonRoot ||
        comparisonPath.startsWith(comparisonRoot.replace(/\/$/, "") + "/")
      );
    })
  );
}

export function resolveArtifactReference(value: string, cwd: string): string | null {
  if (!plausibleArtifactPath(value)) return null;
  let decoded = value.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    /* Plain filenames can contain percent. */
  }
  if ((URI_SCHEME.test(decoded) && !WINDOWS_DRIVE_PATH.test(decoded)) || decoded.includes("\0"))
    return null;
  const pathMod = artifactPathModule(decoded, cwd);
  if (!pathMod.isAbsolute(decoded) && !pathMod.isAbsolute(cwd)) return null;
  const path = pathMod.resolve(cwd, decoded);
  if (!plausibleArtifactPath(path)) return null;
  const extension = pathMod.extname(path).slice(1).toLowerCase();
  return EXTENSIONS.has(extension) ? path : null;
}
/** Quoted/Markdown paths retain spaces; bare paths are intentionally conservative and stop at full-width punctuation. */
export function referencedPaths(value: unknown): string[] {
  const paths: string[] = [];
  const visit = (item: unknown, depth: number) => {
    if (depth > 12) return;
    if (typeof item === "string") {
      // Providers occasionally store JSON envelopes as text. Unwrap before scanning.
      if (/^\s*[[{]/.test(item)) {
        try {
          const parsed: unknown = JSON.parse(item);
          visit(parsed, depth + 1);
          return;
        } catch {
          /* prose */
        }
      }
      const pattern =
        /\]\((?:<([^<>\n]*?\.(?:png|jpe?g|webp|gif|html|pdf|pptx|mp4|mov|m4v|webm|md|docx|xlsx|csv|txt|apk|ipa|exe))(?::\d+)?>|([^()<>\n]*?\.(?:png|jpe?g|webp|gif|html|pdf|pptx|mp4|mov|m4v|webm|md|docx|xlsx|csv|txt|apk|ipa|exe))(?::\d+)?)\)|[`"']([^\n`"']*?\.(?:png|jpe?g|webp|gif|html|pdf|pptx|mp4|mov|m4v|webm|md|docx|xlsx|csv|txt|apk|ipa|exe))[`"']|(?:^|[\s=(：，。；！？、（）【】《》「」『』“”‘’])((?:[a-z]:[/\\])?[^\s<>`"'()[\]{}:,;：，。；！？、（）【】《》「」『』“”‘’]+\.(?:png|jpe?g|webp|gif|html|pdf|pptx|mp4|mov|m4v|webm|md|docx|xlsx|csv|txt|apk|ipa|exe))(?=$|[\s)\],;:.：，。；！？、（）【】《》「」『』“”‘’])/gim;
      for (const match of item.matchAll(pattern)) {
        const path = (match[1] ?? match[2] ?? match[3] ?? match[4])?.replace(/^<|>$/g, "");
        if (path && plausibleArtifactPath(path)) paths.push(path);
      }
    } else if (Array.isArray(item)) item.forEach((entry) => visit(entry, depth + 1));
    else if (typeof item === "object" && item !== null) {
      for (const [key, entry] of Object.entries(item)) {
        // Inline image bytes never belong in path scanning.
        if (!["data", "base64", "diffStr", "oldStr", "newStr"].includes(key))
          visit(entry, depth + 1);
      }
    }
  };
  visit(value, 0);
  return paths;
}
export function collectArtifactCandidates(
  records: readonly ArtifactRecord[],
  attachmentsDir: string,
): ReferenceCandidate[] {
  const candidates: ReferenceCandidate[] = [];
  const add = (
    row: ArtifactRecord,
    value: string,
    source: WallArtifact["source"],
    name?: string,
  ) => {
    const path =
      source === "attachment" && NodePath.isAbsolute(value)
        ? NodePath.normalize(value)
        : resolveArtifactReference(value, row.cwd);
    if (path)
      candidates.push({
        threadId: row.threadId,
        reference: value,
        cwd: row.cwd,
        path,
        name: name ?? artifactPathModule(path).basename(path),
        source,
        createdAt: row.createdAt,
      });
  };
  for (const row of records) {
    const p = row.payload;
    if (Array.isArray(p.attachments)) {
      for (const value of p.attachments) {
        const a = value as Partial<ChatAttachment>;
        if (
          (a.type !== "image" && a.type !== "file") ||
          typeof a.id !== "string" ||
          typeof a.name !== "string" ||
          typeof a.mimeType !== "string"
        )
          continue;
        const path = resolveAttachmentPath({ attachmentsDir, attachment: a as ChatAttachment });
        if (path) add(row, path, "attachment", a.name);
      }
    }
    if (p.type === "dynamic_tool") {
      const html = htmlRenderFromToolItem({
        toolName: typeof p.toolName === "string" ? p.toolName : null,
        output: p.output,
      });
      if (html) {
        const path = resolveAttachmentPathById({ attachmentsDir, attachmentId: html.attachmentId });
        if (path) add(row, path, "html", html.title + ".html");
      }
    }
    if (p.type === "file_change") {
      const changes = Array.isArray(p.changes) ? p.changes : [];
      if (typeof p.fileName === "string") add(row, p.fileName, "file_change");
      for (const change of changes) {
        if (
          typeof change === "object" &&
          change !== null &&
          "path" in change &&
          typeof change.path === "string"
        )
          add(row, change.path, "file_change");
      }
    }
    if (
      p.type === "command_execution" ||
      p.type === "dynamic_tool" ||
      p.type === "assistant_message" ||
      p.type === "user_message" ||
      p.role === "assistant" ||
      p.role === "user"
    ) {
      const texts =
        p.type === "command_execution" || p.type === "dynamic_tool"
          ? [p.input, p.output]
          : [p.text];
      for (const value of texts)
        for (const path of referencedPaths(value)) add(row, path, "path_reference");
    }
  }
  return candidates;
}
/** Parse literal cd operands only; never execute shell text or expand variables/substitutions. */
export function commandDirectories(input: unknown, cwd: string, homeDir: string): string[] {
  const directories: string[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 12) return;
    if (typeof value === "string") {
      if (/^\s*[[{]/.test(value)) {
        try {
          visit(JSON.parse(value), depth + 1);
          return;
        } catch {
          /* shell text */
        }
      }
      let current = cwd;
      // Recognise command boundaries, && chains and quoted/escaped spaces.
      const cd = /(?:^|&&|\|\||[;\n])\s*cd\s+(?:--\s+)?("[^"\n]*"|'[^'\n]*'|(?:\\.|[^\s;&|])+)/g;
      for (const match of value.matchAll(cd)) {
        let operand = match[1]!;
        if (/[$`]/.test(operand)) continue;
        operand = operand.replace(/^(["'])(.*)\1$/, "$2").replace(/\\([\s\\"'])/g, "$1");
        if (operand === "~" || operand.startsWith("~/")) operand = homeDir + operand.slice(1);
        const pathMod = artifactPathModule(operand, current);
        if (!pathMod.isAbsolute(operand) && !pathMod.isAbsolute(current)) continue;
        current = pathMod.resolve(current, operand);
        directories.push(current);
      }
    } else if (Array.isArray(value)) value.forEach((v) => visit(v, depth + 1));
    else if (typeof value === "object" && value !== null)
      for (const [key, entry] of Object.entries(value))
        if (!["data", "base64", "output", "diffStr", "oldStr", "newStr"].includes(key))
          visit(entry, depth + 1);
  };
  visit(input, 0);
  return directories;
}
/** Stay inside home, stopping at its immediate child. Never add home itself as a search root. */
export function artifactParentRoots(directory: string, homeDir: string): string[] {
  const pathMod = artifactPathModule(directory, homeDir);
  const home = pathMod.resolve(homeDir);
  let current = pathMod.resolve(directory);
  const roots: string[] = [];
  while (roots.length < 50) {
    const relative = pathMod.relative(home, current);
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(".." + pathMod.sep) ||
      pathMod.isAbsolute(relative)
    )
      break;
    roots.push(current);
    current = pathMod.dirname(current);
  }
  return roots;
}
/** Extracts only lightweight path references and inferred directories, discarding raw message/tool payloads. */
export function extractThreadArtifactHints(
  records: readonly ArtifactRecord[],
  attachmentsDir: string,
  homeDir: string,
): ExtractedThreadArtifactHints {
  const candidates = new Map<string, ReferenceCandidate>();
  for (const candidate of collectArtifactCandidates(records, attachmentsDir)) {
    const key = JSON.stringify([
      candidate.threadId,
      candidate.cwd,
      candidate.reference,
      candidate.source,
      candidate.name,
    ]);
    const previous = candidates.get(key);
    if (!previous || candidate.createdAt < previous.createdAt) candidates.set(key, candidate);
  }
  const cwdsByThread = new Map<string, Set<string>>();
  const dirs: Array<{ readonly threadId: string; readonly directory: string }> = [];
  for (const row of records) {
    const pathMod = artifactPathModule(row.cwd);
    if (pathMod.isAbsolute(row.cwd)) {
      let set = cwdsByThread.get(row.threadId);
      if (!set) {
        set = new Set();
        cwdsByThread.set(row.threadId, set);
      }
      if (set.size < 50) set.add(pathMod.resolve(row.cwd));
    }
    if (row.payload.type === "command_execution" || row.payload.type === "dynamic_tool") {
      for (const directory of commandDirectories(row.payload.input, row.cwd, homeDir)) {
        dirs.push({ threadId: row.threadId, directory });
      }
    }
  }
  const cwds: Array<{ readonly threadId: string; readonly cwd: string }> = [];
  for (const [threadId, set] of cwdsByThread) {
    for (const cwd of set) cwds.push({ threadId, cwd });
  }
  return {
    candidates: [...candidates.values()],
    cwds,
    commandDirectories: dirs,
  };
}

/** Two passes keep inferred roots thread-local and independent of message traversal order. */
export async function resolveArtifactCandidatesFromHints(
  hintsList: readonly ExtractedThreadArtifactHints[],
  options: { homeDir: string; isFile: (path: string) => Promise<boolean> },
): Promise<ArtifactCandidate[]> {
  const raw: ReferenceCandidate[] = [];
  const roots = new Map<string, Set<string>>();
  const rootsFor = (threadId: string) => {
    let set = roots.get(threadId);
    if (!set) {
      set = new Set();
      roots.set(threadId, set);
    }
    return set;
  };
  const addRoots = (threadId: string, directory: string) => {
    const set = rootsFor(threadId);
    for (const root of artifactParentRoots(directory, options.homeDir)) {
      if (set.size >= 50) break;
      set.add(root);
    }
  };
  for (const hints of hintsList) {
    for (const candidate of hints.candidates) raw.push(candidate);
  }
  // Reserve cwd first, then command roots, then validated absolute artifact roots.
  for (const hints of hintsList) {
    for (const { threadId, cwd } of hints.cwds) {
      if (rootsFor(threadId).size < 50) rootsFor(threadId).add(cwd);
    }
  }
  for (const hints of hintsList) {
    for (const { threadId, directory } of hints.commandDirectories) {
      addRoots(threadId, directory);
    }
  }
  const checked = new Map<string, Promise<boolean>>();
  const exists = (path: string) => {
    let check = checked.get(path);
    if (!check) {
      check = options.isFile(path);
      checked.set(path, check);
    }
    return check;
  };
  const expanded = (value: string) => {
    let decoded = value.trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      /* literal percent */
    }
    return decoded.startsWith("~/") ? options.homeDir + decoded.slice(1) : decoded;
  };
  const references = raw.map((candidate) => {
    const reference = expanded(candidate.reference);
    const pathMod = artifactPathModule(reference, candidate.cwd);
    const absolute = pathMod.isAbsolute(reference);
    const direct =
      candidate.source === "attachment"
        ? candidate.path
        : resolveArtifactReference(reference, candidate.cwd);
    return { candidate, reference, pathMod, absolute, direct };
  });
  const batchSize = 8;
  for (let offset = 0; offset < references.length; offset += batchSize) {
    const roots = await Promise.all(
      references
        .slice(offset, offset + batchSize)
        .map(async ({ candidate, pathMod, absolute, direct }) =>
          absolute && direct && (await exists(direct))
            ? { threadId: candidate.threadId, path: pathMod.dirname(direct) }
            : null,
        ),
    );
    for (const root of roots) if (root) addRoots(root.threadId, root.path);
  }
  const resolved: ArtifactCandidate[] = [];
  for (let offset = 0; offset < references.length; offset += batchSize) {
    const entries = await Promise.all(
      references
        .slice(offset, offset + batchSize)
        .map(
          async ({
            candidate: { reference: _reference, cwd, ...candidate },
            reference,
            pathMod,
            absolute,
            direct,
          }) => {
            const roots = rootsFor(candidate.threadId);
            const ownRoot = pathMod.isAbsolute(cwd) ? pathMod.resolve(cwd) : cwd;
            if (direct && (absolute || roots.has(ownRoot)) && (await exists(direct)))
              return { ...candidate, path: direct };
            if (absolute) return null;
            let match: string | undefined;
            for (const base of roots) {
              if (base === ownRoot) continue;
              const path = resolveArtifactReference(reference, base);
              if (path && path !== match && (await exists(path))) {
                if (match !== undefined) return null;
                match = path;
              }
            }
            return match === undefined ? null : { ...candidate, path: match };
          },
        ),
    );
    for (const entry of entries) if (entry) resolved.push(entry);
  }
  return resolved;
}

/** Two passes keep inferred roots thread-local and independent of message traversal order. */
export async function resolveArtifactCandidates(
  records: readonly ArtifactRecord[],
  attachmentsDir: string,
  options: { homeDir: string; isFile: (path: string) => Promise<boolean> },
): Promise<ArtifactCandidate[]> {
  return resolveArtifactCandidatesFromHints(
    [extractThreadArtifactHints(records, attachmentsDir, options.homeDir)],
    options,
  );
}

/** Dedupe after canonicalisation/existence checks; keep the first timestamp and strongest provenance. */
export function dedupeCandidates(candidates: readonly ArtifactCandidate[]): ArtifactCandidate[] {
  const priority = { attachment: 0, html: 1, file_change: 2, path_reference: 3 };
  const byPath = new Map<string, ArtifactCandidate>();
  for (const c of [...candidates].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.threadId.localeCompare(b.threadId),
  )) {
    const previous = byPath.get(c.path);
    if (!previous) byPath.set(c.path, c);
    else if (priority[c.source] < priority[previous.source])
      byPath.set(c.path, { ...previous, source: c.source, name: c.name });
  }
  return [...byPath.values()].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.path.localeCompare(b.path),
  );
}

/** Only inferred references need proof that the file was made/changed during this thread. */
export function artifactReferenceIsFresh(
  source: WallArtifact["source"],
  mtimeMs: number,
  threadCreatedAt: string,
): boolean {
  if (source !== "path_reference") return true;
  const createdAt = Date.parse(threadCreatedAt);
  return (
    Number.isFinite(createdAt) && Number.isFinite(mtimeMs) && mtimeMs >= createdAt - 5 * 60_000
  );
}
