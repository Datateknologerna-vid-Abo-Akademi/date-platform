import { createFileRoute, getRouteApi, Link, redirect, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Receipt, Upload } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { checkExpenseSubmitAccessFn, submitExpenseClaimFn } from "@/features/expenses/server-fns";
import { uploadExpenseReceipt } from "@/features/expenses/uploads";
import {
  ALLOWED_RECEIPT_EXTENSIONS,
  isValidIban,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS_PER_CLAIM,
  MAX_TOTAL_RECEIPT_BYTES,
  parsePositiveEurToCents,
} from "@/features/expenses/validation";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

async function uploadReceiptsWithConcurrency(
  files: File[],
  concurrency = 3,
): Promise<Array<Awaited<ReturnType<typeof uploadExpenseReceipt>>>> {
  const results = new Array<Awaited<ReturnType<typeof uploadExpenseReceipt>>>(files.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, files.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < files.length) {
        const index = nextIndex++;
        const file = files[index];
        if (file) {
          results[index] = await uploadExpenseReceipt(file);
        }
      }
    }),
  );
  return results;
}

export const Route = createFileRoute("/expenses/new")({
  beforeLoad: async ({ location }) => {
    const access = await checkExpenseSubmitAccessFn();
    if (!access.enabled) {
      throw redirect({ to: "/expenses" });
    }
    if (!access.authenticated) {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Ny kostnadsersättning", en: "New expense claim", fi: "Uusi kulukorvaus" },
      matches,
      { noIndex: true },
    ),
  component: NewExpenseClaimPage,
});

function NewExpenseClaimPage() {
  const { currentUser } = rootRouteApi.useLoaderData();
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const [recipientName, setRecipientName] = React.useState(currentUser?.name ?? "");
  const [description, setDescription] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [paymentMethod, setPaymentMethod] = React.useState<"bank" | "cash" | "">("");
  const [bankAccount, setBankAccount] = React.useState("");
  const [files, setFiles] = React.useState<File[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (files.length === 0) {
      setError(
        locale === "en"
          ? "Attach at least one receipt."
          : locale === "fi"
            ? "Liitä vähintään yksi kuitti."
            : "Bifoga minst ett kvitto.",
      );
      return;
    }
    if (files.length > MAX_RECEIPTS_PER_CLAIM) {
      setError(
        locale === "en"
          ? `Attach at most ${MAX_RECEIPTS_PER_CLAIM} receipts.`
          : locale === "fi"
            ? `Voit liittää enintään ${MAX_RECEIPTS_PER_CLAIM} kuittia.`
            : `Bifoga högst ${MAX_RECEIPTS_PER_CLAIM} kvitton.`,
      );
      return;
    }

    let totalBytes = 0;
    for (const file of files) {
      if (file.size <= 0 || file.size > MAX_RECEIPT_BYTES) {
        setError(
          locale === "en"
            ? `Each receipt must be at most 10 MB (${file.name}).`
            : locale === "fi"
              ? `Kukin kuitti saa olla enintään 10 Mt (${file.name}).`
              : `Varje kvitto får vara högst 10 MB (${file.name}).`,
        );
        return;
      }
      const dot = file.name.lastIndexOf(".");
      const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : "";
      if (!ALLOWED_RECEIPT_EXTENSIONS.has(ext)) {
        setError(
          locale === "en"
            ? `Unsupported receipt file type (${file.name}). Use JPG, PNG, GIF, WEBP, or PDF.`
            : locale === "fi"
              ? `Tiedostotyyppiä ei tueta (${file.name}). Käytä JPG, PNG, GIF, WEBP tai PDF.`
              : `Filtypen stöds inte (${file.name}). Använd JPG, PNG, GIF, WEBP eller PDF.`,
        );
        return;
      }
      totalBytes += file.size;
    }
    if (totalBytes > MAX_TOTAL_RECEIPT_BYTES) {
      setError(
        locale === "en"
          ? "Combined receipt size cannot exceed 30 MB."
          : locale === "fi"
            ? "Kuittien yhteenlaskettu koko saa olla enintään 30 Mt."
            : "Den sammanlagda storleken på kvittona får inte överstiga 30 MB.",
      );
      return;
    }

    const amountCents = parsePositiveEurToCents(amount);
    if (amountCents === null) {
      setError(
        locale === "en"
          ? "Enter a valid amount."
          : locale === "fi"
            ? "Syötä kelvollinen summa."
            : "Ange ett giltigt belopp.",
      );
      return;
    }
    if (paymentMethod !== "bank" && paymentMethod !== "cash") {
      setError(
        locale === "en"
          ? "Select a payment method."
          : locale === "fi"
            ? "Valitse maksutapa."
            : "Välj betalningsmetod.",
      );
      return;
    }
    if (paymentMethod === "bank" && !isValidIban(bankAccount)) {
      setError(
        locale === "en"
          ? "Enter a valid IBAN account number."
          : locale === "fi"
            ? "Syötä kelvollinen IBAN-tilinumero."
            : "Ange ett giltigt IBAN-kontonummer.",
      );
      return;
    }

    setBusy(true);
    try {
      const receipts = await uploadReceiptsWithConcurrency(files);
      const result = await submitExpenseClaimFn({
        data: {
          recipientName,
          description,
          amountCents,
          paymentMethod,
          bankAccount: paymentMethod === "bank" ? bankAccount : "",
          receipts,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "expenses_disabled"
            ? locale === "en"
              ? "Expense claims are disabled for this association."
              : locale === "fi"
                ? "Kulukorvaukset eivät ole käytössä tälle yhdistykselle."
                : "Kostnadsersättningar är avstängda för denna förening."
            : locale === "en"
              ? "Could not submit the claim. Check the amount, IBAN, and receipts."
              : locale === "fi"
                ? "Hakemusta ei voitu lähettää. Tarkista summa, IBAN ja kuitit."
                : "Kunde inte skicka in ersättningsansökan. Kontrollera belopp, IBAN och kvitton.",
        );
        return;
      }
      await navigate({ to: "/expenses/$claimId", params: { claimId: result.claimId } });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : locale === "en"
            ? "Could not submit the claim."
            : locale === "fi"
              ? "Hakemusta ei voitu lähettää."
              : "Kunde inte skicka in ersättningsansökan.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link
        to="/expenses"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {locale === "en"
          ? "All claims"
          : locale === "fi"
            ? "Kaikki kulukorvaukset"
            : "Alla kostnadsersättningar"}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Receipt className="h-6 w-6" />
          {locale === "en"
            ? "New expense claim"
            : locale === "fi"
              ? "Uusi kulukorvaus"
              : "Ny kostnadsersättning"}
        </h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {locale === "en" ? "Claim details" : locale === "fi" ? "Tiedot" : "Uppgifter"}
          </CardTitle>
          <CardDescription>
            {locale === "en"
              ? "Attach photos or PDFs of the receipts (max 10 MB each, 30 MB total)."
              : locale === "fi"
                ? "Liitä kuvat tai PDF-tiedostot kuiteista (enintään 10 Mt / tiedosto, 30 Mt yhteensä)."
                : "Bifoga bilder eller PDF-filer på kvittona (max 10 MB per fil, 30 MB totalt)."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="expense-recipient" className="text-sm font-medium">
                {locale === "en"
                  ? "Recipient name"
                  : locale === "fi"
                    ? "Saajan nimi"
                    : "Mottagarens namn"}
              </label>
              <Input
                id="expense-recipient"
                required
                maxLength={200}
                value={recipientName}
                onChange={(event) => setRecipientName(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="expense-description" className="text-sm font-medium">
                  {locale === "en" ? "Description" : locale === "fi" ? "Kuvaus" : "Beskrivning"}
                </label>
                <span className="text-xs tabular-nums text-[var(--muted-foreground)]">
                  {description.length} / 2000
                </span>
              </div>
              <textarea
                id="expense-description"
                required
                maxLength={2000}
                rows={4}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 text-sm"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="expense-amount" className="text-sm font-medium">
                  {locale === "en"
                    ? "Amount (EUR)"
                    : locale === "fi"
                      ? "Summa (EUR)"
                      : "Belopp (EUR)"}
                </label>
                <Input
                  id="expense-amount"
                  required
                  inputMode="decimal"
                  placeholder="25,50"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="expense-payment" className="text-sm font-medium">
                  {locale === "en"
                    ? "Payment method"
                    : locale === "fi"
                      ? "Maksutapa"
                      : "Betalningsmetod"}
                </label>
                <select
                  id="expense-payment"
                  required
                  value={paymentMethod}
                  onChange={(event) => setPaymentMethod(event.target.value as "bank" | "cash" | "")}
                  className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
                >
                  <option value="">
                    {locale === "en"
                      ? "Select payment method"
                      : locale === "fi"
                        ? "Valitse maksutapa"
                        : "Välj betalningsmetod"}
                  </option>
                  <option value="bank">
                    {locale === "en"
                      ? "Bank transfer"
                      : locale === "fi"
                        ? "Tilisiirto"
                        : "Banköverföring"}
                  </option>
                  <option value="cash">
                    {locale === "en" ? "Cash" : locale === "fi" ? "Käteinen" : "Kontant"}
                  </option>
                </select>
              </div>
            </div>

            {paymentMethod === "bank" ? (
              <div className="space-y-1.5">
                <label htmlFor="expense-iban" className="text-sm font-medium">
                  IBAN
                </label>
                <Input
                  id="expense-iban"
                  required
                  value={bankAccount}
                  onChange={(event) => setBankAccount(event.target.value)}
                  placeholder="FI21 1234 5600 0007 85"
                />
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="expense-receipts" className="text-sm font-medium">
                {locale === "en" ? "Receipts" : locale === "fi" ? "Kuitit" : "Kvitton"}
              </label>
              <Input
                id="expense-receipts"
                type="file"
                multiple
                required
                accept="image/jpeg,image/png,image/gif,image/webp,application/pdf"
                className="h-auto cursor-pointer py-1.5 file:mr-3 file:cursor-pointer file:rounded file:border-0 file:bg-[var(--assoc-button-bg)] file:px-3 file:py-1 file:text-xs file:font-semibold file:text-[var(--assoc-button-fg)]"
                onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
              />
              {files.length > 0 ? (
                <p className="text-xs text-[var(--muted-foreground)]">
                  {locale === "en"
                    ? `${files.length} file${files.length === 1 ? "" : "s"} selected`
                    : locale === "fi"
                      ? `${files.length} tiedosto${files.length === 1 ? "" : "a"} valittu`
                      : `${files.length} ${files.length === 1 ? "fil" : "filer"} vald`}
                </p>
              ) : null}
            </div>

            {error ? (
              <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
                {error}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy}>
                <Upload className="mr-1.5 h-4 w-4" />
                {busy
                  ? locale === "en"
                    ? "Uploading..."
                    : locale === "fi"
                      ? "Ladataan..."
                      : "Laddar upp..."
                  : locale === "en"
                    ? "Submit claim"
                    : locale === "fi"
                      ? "Lähetä"
                      : "Skicka in"}
              </Button>
              <Link
                to="/expenses"
                className="text-sm font-medium text-[var(--muted-foreground)] hover:underline"
              >
                {locale === "en" ? "Cancel" : locale === "fi" ? "Peruuta" : "Avbryt"}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
