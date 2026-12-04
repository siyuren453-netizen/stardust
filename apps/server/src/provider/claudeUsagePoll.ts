import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const CLAUDE_OAUTH_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

export class ClaudeUsageRateLimited extends Schema.TaggedError<ClaudeUsageRateLimited>()(
  "ClaudeUsageRateLimited",
  { retryAfterMillis: Schema.optional(Schema.Number) },
) {
  override get message() {
    return "Claude is rate limiting quota reads.";
  }

  static fromHeader(value: string | undefined, now: number) {
    const header = value?.trim();
    const ms = header
      ? /^\d+$/.test(header)
        ? Number(header) * 1000
        : Date.parse(header) - now
      : NaN;
    return new ClaudeUsageRateLimited({
      retryAfterMillis: Number.isFinite(ms) ? Math.max(0, ms) : undefined,
    });
  }
}
export const isClaudeUsageRateLimited = Schema.is(ClaudeUsageRateLimited);

const COALESCE_MS = 30_000;
const BACKOFF_START_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;

export function makeClaudeUsagePoll<A, E>() {
  type Reading = { readonly value: A; readonly checkedAt: string };
  type RateLimited = ClaudeUsageRateLimited;
  type Account = {
    last?: Reading;
    freshUntil: number;
    retryAt: number;
    nextBackoff: number;
    pending?: Deferred.Deferred<Reading, E | RateLimited>;
  };
  const accounts = new Map<string, Account>();

  const read = Effect.fn("ClaudeUsagePoll.read")(function* <R>(
    key: string,
    fetch: Effect.Effect<A, E | RateLimited, R>,
  ) {
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        let state = accounts.get(key);
        if (state?.pending) return yield* restore(Deferred.await(state.pending));
        if (state && now < state.retryAt) {
          return state.last ?? (yield* new ClaudeUsageRateLimited({}));
        }
        if (state?.last && now < state.freshUntil) return state.last;
        if (!state) {
          state = { freshUntil: 0, retryAt: 0, nextBackoff: BACKOFF_START_MS };
          accounts.set(key, state);
        }
        const account = state;
        const pending = Deferred.makeUnsafe<Reading, E | RateLimited>();
        account.pending = pending;
        const result = yield* restore(
          fetch.pipe(
            Effect.flatMap((value) =>
              Clock.currentTimeMillis.pipe(
                Effect.map((at) => {
                  const reading = { value, checkedAt: DateTime.formatIso(DateTime.makeUnsafe(at)) };
                  account.last = reading;
                  account.freshUntil = at + COALESCE_MS;
                  account.retryAt = 0;
                  account.nextBackoff = BACKOFF_START_MS;
                  return reading;
                }),
              ),
            ),
            Effect.catchIf(isClaudeUsageRateLimited, (limited) =>
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((at) => {
                  account.retryAt = at + (limited.retryAfterMillis ?? account.nextBackoff);
                  account.nextBackoff = Math.min(account.nextBackoff * 2, BACKOFF_MAX_MS);
                  return account.last ? Effect.succeed(account.last) : Effect.fail(limited);
                }),
              ),
            ),
          ),
        ).pipe(Effect.exit);
        delete account.pending;
        yield* Deferred.done(pending, result);
        return yield* result;
      }),
    );
  });

  return {
    read,
    invalidate: (key: string) => {
      const account = accounts.get(key);
      if (account) account.freshUntil = 0;
    },
  };
}
