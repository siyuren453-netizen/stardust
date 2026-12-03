import type { UsageSource } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import {
  formatRelativeHourShort as formatRelativeHourShortWith,
  usageSourceMessages as usageSourceMessagesWith,
} from "./usageFormat.ts";
import type { UsageContractMismatch } from "./usageMerge.ts";

/** Converts known server-authored usage errors at the client display boundary. */
export function formatUsageErrorForClient(
  error: string,
  resolve: MFunctionType = mFallback,
): string {
  const separator = error.indexOf(": ");
  const name = separator === -1 ? null : error.slice(0, separator);
  const message = separator === -1 ? error : error.slice(separator + 2);
  const localized = localizeUsageError(message.trim(), resolve);
  return localized === null
    ? error
    : name === null
      ? localized
      : resolve(msg("{source}: {error}", { source: name, error: localized }));
}

function localizeUsageError(error: string, resolve: MFunctionType): string | null {
  switch (error) {
    case "Could not read the HTTP quota source.":
      return resolve(msg("Could not load the limits from this source. We’ll retry automatically."));
    case "Invalid HTTP quota source URL.":
      return resolve(msg("Check the address of this limits source."));
    case "Could not resolve the quota source token.":
      return resolve(msg("Check the sign-in details for this limits source."));
    default:
      return null;
  }
}

/** Removes transport wording from provider plan names before showing them to users. */
export function formatProviderPlanName(plan: string | null | undefined): string | null {
  if (!plan) return null;
  const cleaned = plan.replace(/\s+Subscription\b/giu, "").trim();
  return cleaned || null;
}

/** @public */
export function usageSourceMessages(
  sources: readonly UsageSource[],
  resolve: MFunctionType = mFallback,
): readonly string[] {
  return usageSourceMessagesWith(sources, (count) =>
    resolve(
      msg(
        "{count, plural, one {{count} malformed or inconsistent usage record was skipped; usage may be incomplete.} other {{count} malformed or inconsistent usage records were skipped; usage may be incomplete.}}",
        { count },
      ),
    ),
  );
}

/** @public */
export function formatUsageContractMismatch(
  environmentLabel: string,
  mismatch: Pick<UsageContractMismatch, "direction">,
  resolve: MFunctionType = mFallback,
): string {
  return mismatch.direction === "serverBehind"
    ? resolve(
        msg("{environment} runs an older server version and is excluded from totals.", {
          environment: environmentLabel,
        }),
      )
    : resolve(
        msg(
          "This client is older than the server on {environment}; its usage is excluded from totals.",
          { environment: environmentLabel },
        ),
      );
}

/** @public */
export function formatRelativeHourShort(
  hourStart: string,
  relativeTo: string,
  timeZone?: string,
  hour12 = true,
  resolve: MFunctionType = mFallback,
  locale?: string,
): string {
  return formatRelativeHourShortWith(
    hourStart,
    relativeTo,
    timeZone,
    hour12,
    (hour, daysAgo) =>
      daysAgo === 0
        ? resolve(msg("{hour} today", { hour }))
        : resolve(msg("{hour} yesterday", { hour })),
    locale,
  );
}
