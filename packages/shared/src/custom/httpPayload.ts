export function isCustomApiRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readCustomServerError(payload: unknown): string | undefined {
  if (!isCustomApiRecord(payload)) return undefined;
  for (const value of [payload.error, payload.message]) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

export function parseCustomEventJson<T>(
  data: string,
  parse: (value: unknown) => T | null,
): T | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  return parse(value);
}
