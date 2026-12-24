import { Plus, Trash2 } from "lucide-react";
import * as React from "react";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type BillingConfigDraft, formatBillingDateInput } from "./validation";

export { type BillingConfigDraft, billingConfigDraftPayload } from "./validation";

export function emptyBillingConfigDraft(eventId: string, nowMs: number): BillingConfigDraft {
  const nextDue = new Date(nowMs + 14 * 86_400_000);
  return {
    eventId,
    integrationType: "invoice",
    basePriceEur: "15.00",
    currency: "EUR",
    dueDate: nextDue.toISOString().slice(0, 10),
    priceSelector: "",
    selectionPricesJson: "{}",
  };
}

type TierRow = { id: number; choice: string; priceEur: string };

function parseJsonToTierRows(raw: string): TierRow[] | null {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed as Record<string, unknown>);
    return entries.map(([choice, cents], index) => ({
      id: index + 1,
      choice,
      priceEur: typeof cents === "number" && Number.isFinite(cents) ? (cents / 100).toFixed(2) : "",
    }));
  } catch {
    return null;
  }
}

function serializeTierRowsToJson(rows: TierRow[]): string {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const key = row.choice.trim();
    if (!key) continue;
    const normalized = row.priceEur.trim().replace(",", ".");
    const eur = Number.parseFloat(normalized);
    if (!Number.isFinite(eur) || eur < 0) continue;
    out[key] = Math.round(eur * 100);
  }
  return JSON.stringify(out);
}

export function BillingConfigFields({
  value,
  onChange,
  eventOptions,
  idPrefix = "billing",
}: {
  value: BillingConfigDraft;
  onChange: (patch: Partial<BillingConfigDraft>) => void;
  eventOptions?: Array<{ id: string; titleSv: string; eventDateStart: Date | string }>;
  idPrefix?: string;
}) {
  const nextRowId = React.useRef(100);
  const [tierRows, setTierRows] = React.useState<TierRow[]>(
    () => parseJsonToTierRows(value.selectionPricesJson) ?? [],
  );

  function syncRows(next: TierRow[]) {
    setTierRows(next);
    onChange({ selectionPricesJson: serializeTierRowsToJson(next) });
  }

  function handleJsonInput(nextJson: string) {
    onChange({ selectionPricesJson: nextJson });
    const parsed = parseJsonToTierRows(nextJson);
    if (parsed) {
      setTierRows(parsed);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {eventOptions ? (
          <label className="admin-label sm:col-span-2" htmlFor={`${idPrefix}-event`}>
            Event
            <select
              id={`${idPrefix}-event`}
              className="admin-input"
              value={value.eventId}
              onChange={(event) => onChange({ eventId: event.target.value })}
              required
            >
              <option value="">Select event...</option>
              {eventOptions.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.titleSv} ({formatBillingDateInput(event.eventDateStart)})
                </option>
              ))}
            </select>
            <span className="admin-help">Each event has one billing configuration.</span>
          </label>
        ) : null}
        <label className="admin-label" htmlFor={`${idPrefix}-integration`}>
          Integration
          <select
            id={`${idPrefix}-integration`}
            className="admin-input"
            value={value.integrationType}
            onChange={(event) =>
              onChange({
                integrationType: event.target.value === "stripe" ? "stripe" : "invoice",
              })
            }
          >
            <option value="invoice">Invoice (Finnish ref)</option>
            <option value="stripe">Stripe</option>
          </select>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-due`}>
          Due date
          <DateTimePicker
            variant="admin"
            id={`${idPrefix}-due`}
            mode="date"
            required
            value={value.dueDate}
            onChange={(dueDate) => onChange({ dueDate })}
          />
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-price`}>
          Base price ({value.currency || "EUR"})
          <Input
            id={`${idPrefix}-price`}
            required
            value={value.basePriceEur}
            onChange={(event) => onChange({ basePriceEur: event.target.value })}
            placeholder="15.00"
          />
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-currency`}>
          Currency
          <Input
            id={`${idPrefix}-currency`}
            required
            value={value.currency}
            maxLength={3}
            onChange={(event) => onChange({ currency: event.target.value.toUpperCase() })}
            placeholder="EUR"
          />
        </label>
        <label className="admin-label sm:col-span-2" htmlFor={`${idPrefix}-selector`}>
          Price selector field (optional)
          <Input
            id={`${idPrefix}-selector`}
            value={value.priceSelector}
            onChange={(event) => onChange({ priceSelector: event.target.value })}
            placeholder="drink_option"
          />
          <span className="admin-help">
            Registration form field used to pick a price tier. Leave blank for the base price.
          </span>
        </label>
      </div>

      <div className="space-y-3 rounded-xl border border-[var(--border)] bg-stone-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-stone-800">
              Price tiers ({value.currency || "EUR"})
            </p>
            <p className="text-xs text-stone-500">
              Map registration choices to prices in {value.currency || "EUR"}. Automatically saved
              as cents JSON.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              nextRowId.current += 1;
              setTierRows((current) => [
                ...current,
                { id: nextRowId.current, choice: "", priceEur: value.basePriceEur || "15.00" },
              ]);
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Add tier
          </Button>
        </div>

        {tierRows.length > 0 ? (
          <div className="space-y-2">
            {tierRows.map((row) => (
              <div key={row.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px_auto]">
                <Input
                  value={row.choice}
                  placeholder="Alkohol"
                  aria-label="Choice label"
                  onChange={(event) =>
                    syncRows(
                      tierRows.map((item) =>
                        item.id === row.id ? { ...item, choice: event.target.value } : item,
                      ),
                    )
                  }
                />
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={row.priceEur}
                  placeholder="20.00"
                  aria-label="Tier price"
                  onChange={(event) =>
                    syncRows(
                      tierRows.map((item) =>
                        item.id === row.id ? { ...item, priceEur: event.target.value } : item,
                      ),
                    )
                  }
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Remove tier"
                  onClick={() => syncRows(tierRows.filter((item) => item.id !== row.id))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        <label className="admin-label" htmlFor={`${idPrefix}-json`}>
          Selection prices JSON (cents)
          <Input
            id={`${idPrefix}-json`}
            value={value.selectionPricesJson}
            onChange={(event) => handleJsonInput(event.target.value)}
            placeholder='{"Alkohol": 2000, "Alkoholfritt": 1500}'
          />
        </label>
      </div>
    </div>
  );
}
