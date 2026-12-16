import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { HttpQuotaResponse } from "./providerUsageLimits.ts";

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(HttpQuotaResponse));
const response = (windows: readonly unknown[]) =>
  JSON.stringify({ version: 1, accounts: [{ id: "source", label: "Quota", windows }] });
const window = { id: "credits", kind: "monthly", label: "Monthly credits", usedPercent: 0 };
const amount = { used: 0, limit: 1000, unit: "credits" };

it("decodes percentage-only and credit windows together", () => {
  const windows = [
    { ...window, id: "legacy" },
    { ...window, amount },
  ];
  expect(decode(response(windows)).accounts[0]?.windows).toEqual(windows);
});

it.each([{ used: -1 }, { limit: 0 }, { unit: "tokens" }])(
  "rejects an invalid credit amount %j",
  (invalid) => {
    expect(() => decode(response([{ ...window, amount: { ...amount, ...invalid } }]))).toThrow();
  },
);
