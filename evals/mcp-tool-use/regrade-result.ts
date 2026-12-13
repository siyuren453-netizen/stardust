/** Matching a revised grader does not complete a sample the runner cut short. */
export function regradeResult<T extends { readonly pass: boolean }>(
  checks: ReadonlyArray<T>,
  stopReason: string | undefined,
) {
  const failed = checks.filter((check) => !check.pass);
  const cut = failed.length === 0 && stopReason === "failed_early";
  return { failed, cut, pass: failed.length === 0 && !cut };
}
