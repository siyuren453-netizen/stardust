import { useGT } from "gt-react";
import type { ReactNode } from "react";
import { useQuotaPanelText } from "../../custom/i18n/quotaPanelText";

export function AccountCount({
  total,
  available,
}: {
  total: number;
  available?: number | undefined;
}) {
  const gt = useGT();
  return (
    <span className="block text-xs font-normal text-muted-foreground tabular-nums">
      {available === undefined
        ? gt("{count, plural, one {# account} other {# accounts}}", { count: total })
        : gt(
            "{count, plural, one {# account, {available} available} other {# accounts, {available} available}}",
            { count: total, available },
          )}
    </span>
  );
}

export function QuotaReading({
  label,
  remaining,
  reset,
  balance,
  pace,
  preview,
}: {
  label: string;
  remaining: number;
  reset: ReactNode;
  balance?: string | undefined;
  pace?: number | null;
  preview?: boolean;
}) {
  const { t } = useQuotaPanelText();
  const width = Math.min(100, Math.max(0, remaining));
  return (
    <div data-quota-reading="">
      <span className="text-xs text-muted-foreground">
        {balance === undefined ? t("{window} remaining", { window: label }) : label}
      </span>
      <strong data-usage-figure="">
        {balance ?? `${Math.round(remaining)}%`}
        {preview ? <small> → 100%</small> : null}
      </strong>
      <div data-quota-meter="" aria-hidden>
        <div data-quota-fill="" style={{ width: `${width}%` }} />
        {preview ? <span data-quota-preview="" style={{ insetInlineStart: `${width}%` }} /> : null}
        {pace != null ? <span data-usage-pace="" style={{ insetInlineStart: `${pace}%` }} /> : null}
      </div>
      {reset ? <span className="text-xs text-muted-foreground">{reset}</span> : null}
    </div>
  );
}
