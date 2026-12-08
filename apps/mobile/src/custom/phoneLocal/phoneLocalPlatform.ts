import {
  PrimaryConnectionRegistration,
  PrimaryConnectionTarget,
  type PlatformConnectionRegistration,
} from "@t3tools/client-runtime/connection";
import {
  EnvironmentId,
  PHONE_LOCAL_ENV_ID,
  PHONE_LOCAL_HTTP_ORIGIN,
  PHONE_LOCAL_WS_ORIGIN,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  getPhoneControlSettings,
  hydratePhoneControlSettings,
  subscribePhoneControlSettings,
} from "../phoneControl/phoneControlSettings";

function currentPhoneLocalRegistrations(): ReadonlyArray<PlatformConnectionRegistration> {
  const settings = getPhoneControlSettings();
  if (!settings.localRuntimeEnabled) {
    return [];
  }
  return [
    new PrimaryConnectionRegistration({
      target: new PrimaryConnectionTarget({
        environmentId: EnvironmentId.make(PHONE_LOCAL_ENV_ID),
        label: settings.deviceLabel || m(msg("Phone Local")),
        httpBaseUrl: PHONE_LOCAL_HTTP_ORIGIN,
        wsBaseUrl: PHONE_LOCAL_WS_ORIGIN,
      }),
    }),
  ];
}

export function phoneLocalPlatformRegistrationsStream(): Stream.Stream<
  ReadonlyArray<PlatformConnectionRegistration>
> {
  return Stream.callback<ReadonlyArray<PlatformConnectionRegistration>>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let lastEnabled: boolean | null = null;
        let lastLabel: string | null = null;
        const emitIfChanged = () => {
          const settings = getPhoneControlSettings();
          if (settings.localRuntimeEnabled === lastEnabled && settings.deviceLabel === lastLabel) {
            return;
          }
          lastEnabled = settings.localRuntimeEnabled;
          lastLabel = settings.deviceLabel;
          Queue.offerUnsafe(queue, currentPhoneLocalRegistrations());
        };

        emitIfChanged();
        const unsubscribe = subscribePhoneControlSettings(emitIfChanged);
        void hydratePhoneControlSettings().then(emitIfChanged);
        return { unsubscribe };
      }),
      ({ unsubscribe }) => Effect.sync(unsubscribe),
    ).pipe(Effect.asVoid),
  );
}
