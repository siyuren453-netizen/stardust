import * as NodeDns from "node:dns";
import * as NodeNet from "node:net";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { allAddressesMatch, isGloballyRoutable } from "../egress.ts";

/**
 * Hosts that may receive webhooks although they are private or plain `http:`, for testing
 * against a local receiver. Comma-separated host names or addresses; unset denies them all.
 */
export const ALLOWED_HOSTS_ENV = "T3CODE_MCP_WEBHOOK_ALLOWED_HOSTS";

export const allowedHosts = Config.String(ALLOWED_HOSTS_ENV).pipe(
  Config.withDefault(""),
  Config.map((value) => value.split(",").filter((host) => host.trim() !== "")),
);

export class WebhookAddressRejected extends Schema.TaggedError<WebhookAddressRejected>()(
  "WebhookAddressRejected",
  { message: Schema.String },
) {}

const hostOf = (url: URL) => url.hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();

const resolveAll = (host: string) =>
  Effect.callback<ReadonlyArray<NodeDns.LookupAddress>, Error>((resume) => {
    NodeDns.lookup(host, { all: true }, (error, addresses) =>
      resume(error === null ? Effect.succeed(addresses) : Effect.fail(error)),
    );
  });

/**
 * The webhook address check and the client deliveries go through. The client resolves again
 * as it connects, to the address it checks, so DNS rebinding cannot reach a private address;
 * TLS still sees the host name. Undici's dispatcher never follows redirects.
 */
export const make = (hosts: ReadonlyArray<string>) => {
  const allowed = new Set(hosts.map((host) => host.trim().toLowerCase()));
  const check = Effect.fn("McpWebhookTransport.check")(function* (url: URL) {
    const host = hostOf(url);
    if (allowed.has(host)) return;
    const addresses =
      NodeNet.isIP(host) !== 0
        ? [{ address: host }]
        : yield* resolveAll(host).pipe(
            // A subscribe holds its slot while this runs, and a delivery's request timeout
            // does not cover it, so a slow resolver counts as no answer.
            Effect.timeout("5 seconds"),
            Effect.mapError(
              () => new WebhookAddressRejected({ message: `${host} could not be resolved` }),
            ),
          );
    if (!allAddressesMatch(addresses, isGloballyRoutable)) {
      return yield* new WebhookAddressRejected({ message: `${host} is not a public address` });
    }
  });
  const lookup: NodeNet.LookupFunction = (hostname, lookupOptions, callback) => {
    NodeDns.lookup(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
      if (error !== null) return callback(error, "");
      if (
        !allowed.has(hostname.toLowerCase()) &&
        !allAddressesMatch(addresses, isGloballyRoutable)
      ) {
        return callback(
          Object.assign(new Error(`${hostname} is not a public address`), {
            code: "ECONNREFUSED",
          }),
          "",
        );
      }
      if (lookupOptions.all === true) return callback(null, addresses);
      const [first] = addresses;
      return callback(null, first!.address, first!.family);
    });
  };
  return {
    check,
    allowsPlaintext: (url: URL) => allowed.has(hostOf(url)),
    // The Undici client statically imports undici, which a single-executable cannot load.
    layerClient: NodeHttpClient.layerNodeHttpOptions({ lookup }),
  };
};
