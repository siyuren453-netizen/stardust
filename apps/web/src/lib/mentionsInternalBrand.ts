// Includes embedded SDK identifiers (useT3Client) and namespaced tools (mcp__t3_code).
export function mentionsInternalBrand(text: string): boolean {
  return /(?:T3|(?<![a-zA-Z0-9])t3)(?![0-9])/.test(text);
}
