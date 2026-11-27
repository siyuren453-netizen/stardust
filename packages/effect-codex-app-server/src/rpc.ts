import * as Schema from "effect/Schema";
import {
  SERVER_NOTIFICATION_PARAMS as generatedServerNotificationParams,
  type ServerNotificationParamsByMethod as GeneratedServerNotificationParamsByMethod,
} from "./_generated/meta.gen.ts";
import { V2AccountRateLimitsUpdatedNotification } from "./_generated/schema.gen.ts";

export * from "./_generated/meta.gen.ts";

const ordinaryUsageAllowed = Schema.optionalKey(Schema.NullOr(Schema.Boolean));
const accountRateLimitsUpdated = Schema.Struct({
  ...V2AccountRateLimitsUpdatedNotification.fields,
  ordinaryUsageAllowed,
  rateLimits: Schema.Struct({
    ...V2AccountRateLimitsUpdatedNotification.fields.rateLimits.fields,
    ordinaryUsageAllowed,
  }),
});

export const SERVER_NOTIFICATION_PARAMS = {
  ...generatedServerNotificationParams,
  "account/rateLimits/updated": accountRateLimitsUpdated,
};

export type ServerNotificationParamsByMethod = Omit<
  GeneratedServerNotificationParamsByMethod,
  "account/rateLimits/updated"
> & {
  readonly "account/rateLimits/updated": typeof accountRateLimitsUpdated.Type;
};
