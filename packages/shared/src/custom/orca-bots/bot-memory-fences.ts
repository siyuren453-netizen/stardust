// Adapted from Orca. See the MIT license in ./LICENSE.
// Code fences in MEMORY.md: a line inside one reads as code, never as a fact, whatever it looks like.

// A backtick fence's info string has no backtick (CommonMark), so ```x``` is an inline span.
export const BOT_MEMORY_FENCE = /^\s*(`{3,}(?![^`]*`)|~{3,})/;

/** For each place between lines (0: above the first, `lines.length`: below the last), the line
 *  opening the code fence that place is in, or -1: a line put there in a fence reads as code. */
export function botMemoryFenceOpeners(lines: readonly string[]): number[] {
  // The open fence, if any: it closes only on the same character at least as many times.
  let open: { fence: string; line: number } | null = null;
  const openers = [-1];
  lines.forEach((raw, line) => {
    const fence = BOT_MEMORY_FENCE.exec(raw)?.[1];
    if (fence && open === null) {
      open = { fence, line };
    } else if (
      // A closer is the same character, at least as long, with nothing but spaces after it.
      fence &&
      open !== null &&
      fence[0] === open.fence[0] &&
      fence.length >= open.fence.length &&
      raw.trim() === fence
    ) {
      open = null;
    }
    openers.push(open?.line ?? -1);
  });
  return openers;
}
