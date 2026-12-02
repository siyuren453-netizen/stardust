import * as Schema from "effect/Schema";

const nonEmptyText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));
const optionalPathText = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000));
const optionalErrorText = Schema.String.check(Schema.isMaxLength(2_000));
export const BuildProgressTimestamp = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 8.64e15 }),
);

export const BuildProgressReport = Schema.Struct({
  jobId: nonEmptyText,
  project: nonEmptyText,
  platform: Schema.Literals(["windows", "ios", "android", "web", "macos", "linux", "other"]),
  version: nonEmptyText,
  label: Schema.optionalKey(nonEmptyText),
  stage: nonEmptyText,
  percent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  status: Schema.Literals(["running", "succeeded", "failed"]),
  startedAtMs: Schema.optionalKey(BuildProgressTimestamp),
  updatedAtMs: Schema.optionalKey(BuildProgressTimestamp),
  pid: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 ** 31 - 1 }))),
  error: Schema.optionalKey(optionalErrorText),
  sourceThreadId: Schema.optionalKey(nonEmptyText),
  artifactPath: Schema.optionalKey(optionalPathText),
  tailError: Schema.optionalKey(optionalErrorText),
});
export type BuildProgressReport = typeof BuildProgressReport.Type;
