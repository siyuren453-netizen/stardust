export function isLocalUsageAddress(label: string | null | undefined): boolean {
  return /(?:^|[\s/])(?:127(?:\.\d{1,3}){3}|localhost|\[::1\]|0\.0\.0\.0)(?=[:/\s]|$)/i.test(
    label ?? "",
  );
}
