import { expect, it, vi } from "vite-plus/test";

import { computeHeadlineBalance } from "./CustomApiBalancePanel";
import type { CustomApiBalanceData } from "./customApiClient";

vi.mock("expo-haptics", () => ({}));
vi.mock("react-native", () => ({}));
vi.mock("../components/ui/AppActivityIndicator", () => ({}));
vi.mock("../components/ui/AppSymbol", () => ({}));
vi.mock("../components/ui/AppText", () => ({}));
vi.mock("../i18n/I18nProvider", () => ({}));
vi.mock("../lib/clock", () => ({}));
vi.mock("./customApiBalanceStore", () => ({}));

it("distinguishes unavailable balances, spend-only accounts and actual zero balances", () => {
  const gt: Parameters<typeof computeHeadlineBalance>[1] = (message, values) =>
    message.replace("{amount}", String(values?.amount));
  const balance: CustomApiBalanceData = {
    ok: true,
    providerType: "new-api",
    checkedAt: "",
    endpoint: "",
    currency: "USD",
    unlimited: false,
  };
  expect(computeHeadlineBalance(balance, gt)).toMatchObject({ primary: "–", tone: "unavailable" });
  expect(computeHeadlineBalance({ ...balance, used: 17 }, gt).primary).toBe("Used $17.00");
  expect(computeHeadlineBalance({ ...balance, total: 17, used: 17 }, gt)).toMatchObject({
    primary: "$0.00",
    tone: "critical",
  });
  expect(computeHeadlineBalance({ ...balance, unlimited: true, remaining: 0 }, gt).primary).toBe(
    "Unlimited",
  );
});
