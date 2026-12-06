import { themeCssValueFetches, themeCssWithoutDeclarations } from "@t3tools/shared/themeCss";

// Theme CSS comes from imported files and from agents, so it must not fetch: a
// url() on an attribute selector can send what is on screen to another host.
// The browser parses the text first, so the checks see normalized values and
// CSS escapes in a function name cannot dodge them.

type RuleParent = Pick<CSSStyleSheet, "cssRules" | "deleteRule">;

// @keyframes also has both members, but its deleteRule takes a keyframe selector.
const isRuleParent = (rule: CSSRule): rule is CSSRule & RuleParent =>
  "cssRules" in rule && "deleteRule" in rule && !(rule instanceof CSSKeyframesRule);

// A shorthand holding var() leaves its longhands reading "" until substitution.
function pendingLonghands(style: CSSStyleDeclaration): string[] {
  return Array.from(style).filter(
    (property) => !property.startsWith("--") && style.getPropertyValue(property) === "",
  );
}

/** Every declaration block the browser finds in `text`, parsed apart from the theme sheet. */
function parsedStyles(text: string): CSSStyleDeclaration[] {
  const styles: CSSStyleDeclaration[] = [];
  const collect = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if ("style" in rule && rule.style instanceof CSSStyleDeclaration) styles.push(rule.style);
      if ("cssRules" in rule && rule.cssRules instanceof CSSRuleList) collect(rule.cssRules);
    }
  };
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  collect(sheet.cssRules);
  return styles;
}

/**
 * Whether a shorthand that `style` leaves pending can fetch. cssText shows its text until a later
 * declaration overrides one of its longhands; `hiddenFetches` says what to make of one that then
 * does not come back from parsing cssText.
 */
function pendingShorthandFetches(style: CSSStyleDeclaration, hiddenFetches: boolean): boolean {
  const pending = pendingLonghands(style);
  if (pending.length === 0) return false;
  const text = style.cssText;
  if (themeCssValueFetches(text)) return true;
  if (!hiddenFetches) return false;
  const shown = new Set(parsedStyles(`x{${text}}`).flatMap(pendingLonghands));
  return pending.some((longhand) => !shown.has(longhand));
}

/**
 * The theme's source without the var() shorthands that can fetch, so that none is left for a later
 * declaration to hide. The browser parses each candidate alone, as rules and as a block, so
 * escapes resolve as they will.
 */
function withoutFetchingShorthands(css: string): string {
  return themeCssWithoutDeclarations(css, (candidate) =>
    [...parsedStyles(candidate), ...parsedStyles(`x{${candidate}}`)].some((style) =>
      pendingShorthandFetches(style, true),
    ),
  );
}

function stripDeclarations(rule: CSSRule): boolean {
  if (!("style" in rule) || !(rule.style instanceof CSSStyleDeclaration)) return false;
  for (let item = rule.style.length - 1; item >= 0; item--) {
    const property = rule.style.item(item);
    if (themeCssValueFetches(rule.style.getPropertyValue(property))) {
      rule.style.removeProperty(property);
    }
  }
  if (pendingShorthandFetches(rule.style, false)) {
    for (const longhand of pendingLonghands(rule.style)) rule.style.removeProperty(longhand);
  }
  return true;
}

/** Keeps only rule shapes it can check, so a new at-rule that fetches is dropped by default. */
function stripFetches(parent: RuleParent): void {
  for (let index = parent.cssRules.length - 1; index >= 0; index--) {
    const rule = parent.cssRules[index];
    if (!rule) continue;
    const hasStyle = stripDeclarations(rule);
    if (rule instanceof CSSKeyframesRule) {
      for (const frame of rule.cssRules) stripDeclarations(frame);
    } else if (isRuleParent(rule)) {
      stripFetches(rule);
    } else if (rule instanceof CSSPropertyRule) {
      // A registered property's initial value is used wherever var() reads it.
      if (themeCssValueFetches(rule.initialValue ?? "")) parent.deleteRule(index);
    } else if (
      !hasStyle &&
      !(rule instanceof CSSLayerStatementRule) &&
      // Names a namespace without loading it. CSSOM refuses to delete one while style rules remain.
      !(rule instanceof CSSNamespaceRule)
    ) {
      parent.deleteRule(index);
    }
  }
}

const CJK_SANS_FALLBACKS = [
  '"PingFang SC"',
  '"Hiragino Sans GB"',
  '"Microsoft YaHei UI"',
  '"Microsoft YaHei"',
] as const;

const CSS_WIDE_KEYWORDS = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);

const KNOWN_FONT_FAMILY_VARIABLES = new Set([
  "--font",
  "--font-sans",
  "--font-serif",
  "--font-body",
  "--font-display",
  "--font-ui",
  "--font-sidebar",
  "--font-composer",
  "--font-family",
]);

const SKIP_FONT_VARIABLE_NAME =
  /mono|code|size|weight|style|variant|height|spacing|tracking|leading|feature|variation|smoothing|optical|stretch|kerning/i;

const SKIP_FONT_FAMILY_TOKEN =
  /\b(?:ui-monospace|monospace)\b|mono|emoji|symbol|icon|codicon|lucide|nerd/i;

const CJK_FONT_FAMILY_TOKEN =
  /pingfang|yahei|hiragino|noto\s+(?:sans|serif)\s+(?:sc|tc|jp|kr|hk|cjk)|source\s+han|misans|harmonyos|simsun|simhei|songti|kaiti|fangsong|stsong|stheiti|heiti|wenquanyi|sarasa|lxgw|siyuan|meiryo|yu\s+gothic|malgun/i;

const NON_FAMILY_SINGLE_VALUES = new Set([
  "normal",
  "none",
  "auto",
  "bold",
  "bolder",
  "lighter",
  "italic",
  "oblique",
  "sans-serif",
  "serif",
]);

const TRAILING_GENERIC_FAMILIES = new Set([
  "sans-serif",
  "serif",
  "ui-serif",
  "system-ui",
  "cursive",
  "fantasy",
]);

const LEADING_SYSTEM_GENERICS = new Set(["system-ui", "ui-sans-serif", "ui-rounded"]);

function splitFontFamilies(value: string): string[] {
  const parts: string[] = [];
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    const ch = value[index]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ",") {
      const token = value.slice(start, index).trim();
      if (token.length > 0) parts.push(token);
      start = index + 1;
    }
  }
  const tail = value.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

function unquoteFontToken(token: string): string {
  const trimmed = token.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim().toLowerCase();
  }
  return trimmed.toLowerCase();
}

const NON_FAMILY_PREFIX = /^(?:\d|\.|#|(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color-mix)\s*\()/i;

export function appendCjkFallbackToFontStack(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || /\b(?:var|env|calc)\s*\(/i.test(trimmed)) return null;
  if (NON_FAMILY_PREFIX.test(trimmed)) return null;
  const tokens = splitFontFamilies(trimmed);
  if (tokens.length === 0) return null;

  const normalized = tokens.map(unquoteFontToken);
  if (tokens.length === 1) {
    const only = normalized[0]!;
    if (CSS_WIDE_KEYWORDS.has(only) || NON_FAMILY_SINGLE_VALUES.has(only)) return null;
  }
  if (
    normalized.some((name) => SKIP_FONT_FAMILY_TOKEN.test(name) || CJK_FONT_FAMILY_TOKEN.test(name))
  ) {
    return null;
  }

  // Generic `ui-serif` resolves Han glyphs directly to SimSun on Windows before later fonts run.
  const hasConcreteFamily = normalized.some(
    (name) => !TRAILING_GENERIC_FAMILIES.has(name) && !LEADING_SYSTEM_GENERICS.has(name),
  );
  const reordered: string[] = [];
  const deferredUiSerif: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    if (hasConcreteFamily && normalized[index] === "ui-serif") {
      deferredUiSerif.push(tokens[index]!);
    } else {
      reordered.push(tokens[index]!);
    }
  }
  const working = [...reordered, ...deferredUiSerif];
  const workingNormalized = working.map(unquoteFontToken);

  let insertAt = working.length;
  while (insertAt > 0 && TRAILING_GENERIC_FAMILIES.has(workingNormalized[insertAt - 1]!)) {
    insertAt -= 1;
  }
  if (insertAt === 0) {
    while (insertAt < working.length && LEADING_SYSTEM_GENERICS.has(workingNormalized[insertAt]!)) {
      insertAt += 1;
    }
    if (insertAt === 0) return null;
  }

  return [...working.slice(0, insertAt), ...CJK_SANS_FALLBACKS, ...working.slice(insertAt)].join(
    ", ",
  );
}

function isThemeFontFamilyVariable(property: string, value: string): boolean {
  if (!property.startsWith("--")) return false;
  if (KNOWN_FONT_FAMILY_VARIABLES.has(property)) return true;
  return (
    /^--.*font/i.test(property) && !SKIP_FONT_VARIABLE_NAME.test(property) && value.includes(",")
  );
}

function ensureStyleFontCjkFallback(style: CSSStyleDeclaration): void {
  const fontFamily = style.getPropertyValue("font-family");
  if (fontFamily) {
    const updated = appendCjkFallbackToFontStack(fontFamily);
    if (updated !== null) {
      style.setProperty("font-family", updated, style.getPropertyPriority("font-family"));
    }
  }
  const customProperties: string[] = [];
  for (let index = 0; index < style.length; index++) {
    const property = style.item(index);
    if (property.startsWith("--")) customProperties.push(property);
  }
  for (const property of customProperties) {
    const rawValue = style.getPropertyValue(property);
    if (!isThemeFontFamilyVariable(property, rawValue)) continue;
    const updated = appendCjkFallbackToFontStack(rawValue);
    if (updated !== null) {
      style.setProperty(property, updated, style.getPropertyPriority(property));
    }
  }
}

function ensureThemeFontCjkFallback(parent: RuleParent): void {
  for (let index = 0; index < parent.cssRules.length; index++) {
    const rule = parent.cssRules[index];
    if (!rule) continue;
    if (rule instanceof CSSStyleRule) {
      ensureStyleFontCjkFallback(rule.style);
    }
    if (isRuleParent(rule)) {
      ensureThemeFontCjkFallback(rule);
    }
  }
}

function createThemeCssApplier() {
  let themeSheet: CSSStyleSheet | null = null;
  let appliedCss = "";
  return function applyThemeCss(css: string | undefined): void {
    if (typeof document === "undefined" || typeof CSSStyleSheet === "undefined") return;
    const next = css ?? "";
    if (next === appliedCss) return;
    appliedCss = next;
    if (!themeSheet) {
      // Adopted sheets order after the document's own, and they cannot hold @import.
      themeSheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, themeSheet];
    }
    themeSheet.replaceSync(withoutFetchingShorthands(next));
    stripFetches(themeSheet);
    ensureThemeFontCjkFallback(themeSheet);
  };
}
export const applyThemeCss = createThemeCssApplier();
