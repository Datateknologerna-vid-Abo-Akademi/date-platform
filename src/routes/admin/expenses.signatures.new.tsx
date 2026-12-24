import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Eye, FileSignature } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  createExpenseSignatureAdminFn,
  previewExpenseSignaturePdfFn,
} from "@/features/expenses/server-fns";
import { uploadExpenseSignature } from "@/features/expenses/uploads";
import {
  DEFAULT_SIGNATURE_SCALE,
  MAX_SIGNATURE_BYTES,
  MAX_SIGNATURE_SCALE,
  MIN_SIGNATURE_SCALE,
} from "@/features/expenses/validation";

export const Route = createFileRoute("/admin/expenses/signatures/new")({
  loader: ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    return { canChange: permissions.has("expenses.signature.change") };
  },
  component: NewExpenseSignaturePage,
});

function NewExpenseSignaturePage() {
  const { canChange } = Route.useLoaderData();
  const navigate = useNavigate();
  const [name, setName] = React.useState("");
  const [scale, setScale] = React.useState(DEFAULT_SIGNATURE_SCALE);
  const [isActive, setIsActive] = React.useState(true);
  const [uploadedKey, setUploadedKey] = React.useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [previewing, setPreviewing] = React.useState(false);
  const { error, setError, busy: saving, run } = useAdminFormAction();

  React.useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!canChange) {
    return <AdminAccessDenied message="You do not have permission to add treasurer signatures." />;
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size <= 0 || file.size > MAX_SIGNATURE_BYTES) {
      setError("Signature image must be under 2 MB.");
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Upload a PNG, JPEG, or WebP signature image.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(file));
    setUploading(true);
    await run(
      async () => {
        const uploaded = await uploadExpenseSignature(file);
        setUploadedKey(uploaded.storageKey);
      },
      {
        trackBusy: false,
        errorMessage: (err) => {
          setUploadedKey(null);
          return err instanceof Error ? err.message : "Could not upload the signature image.";
        },
        onAfter: () => setUploading(false),
      },
    );
  }

  async function previewOnForm() {
    if (!uploadedKey) {
      setError("Upload a signature image before previewing on the form.");
      return;
    }
    setPreviewing(true);
    await run(
      async () => {
        const result = await previewExpenseSignaturePdfFn({
          data: { storageKey: uploadedKey, scale },
        });
        if (!result) {
          setError("Could not render the preview PDF.");
          return;
        }
        const bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0));
        const blob = new Blob([bytes], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank", "noopener,noreferrer");
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      {
        trackBusy: false,
        errorMessage: "Could not render the preview PDF.",
        onAfter: () => setPreviewing(false),
      },
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!uploadedKey) {
      setError("Upload a signature image first.");
      return;
    }
    await run(
      async () => {
        const result = await createExpenseSignatureAdminFn({
          data: {
            name,
            storageKey: uploadedKey,
            scale,
            isActive,
          },
        });
        if (!result.ok) {
          setError("Could not save the signature. Check the uploaded file and try again.");
          return;
        }
        await navigate({
          to: "/admin/expenses/signatures/$signatureId",
          params: { signatureId: result.signatureId },
        });
      },
      { errorMessage: "Could not save the signature." },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<FileSignature className="h-7 w-7" />}
        title="Add signature"
        description="Upload a transparent PNG or clean JPEG scan of the treasurer signature and adjust its printed scale."
        back={<AdminBackLink to="/admin/expenses/signatures" label="Treasurer signatures" />}
      />

      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <form onSubmit={(event) => void handleSubmit(event)}>
        <AdminSection
          icon={<FileSignature className="h-4 w-4" />}
          title="New signature"
          description="Use Preview on form to verify size and placement on a sample claim PDF before saving."
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!uploadedKey || uploading || previewing || saving}
                onClick={() => void previewOnForm()}
              >
                <Eye className="h-4 w-4" /> {translateAdminPhrase("Preview on form")}
              </Button>
              <div className="flex gap-2">
                <Link to="/admin/expenses/signatures" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={uploading || saving || !uploadedKey}>
                  {saving ? "Saving..." : translateAdminPhrase("Save signature")}
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-5">
            <label className="admin-label" htmlFor="sig-name">
              {translateAdminPhrase("Signature name")}
              <Input
                id="sig-name"
                required
                maxLength={100}
                placeholder="Treasurer 2026"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>

            <div className="space-y-2">
              <label className="admin-label" htmlFor="sig-file">
                {translateAdminPhrase("Signature image")}
                <Input
                  id="sig-file"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploading || saving}
                  onChange={(event) => void handleFileChange(event)}
                />
              </label>
              <p className="text-xs text-stone-500">
                PNG, JPEG, or WebP up to 2 MB. A cropped transparent PNG gives the cleanest result.
              </p>
              {uploading ? (
                <p className="text-xs font-medium text-stone-600">Uploading signature image...</p>
              ) : null}
              {previewUrl ? (
                <div className="rounded-lg border border-[var(--border)] bg-white p-4">
                  <img
                    src={previewUrl}
                    alt="Signature preview"
                    className="max-h-24 max-w-xs object-contain"
                  />
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <label className="admin-label" htmlFor="sig-scale">
                {translateAdminPhrase("Scale (%)")}: {scale}%
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  id="sig-scale"
                  type="range"
                  min={MIN_SIGNATURE_SCALE}
                  max={MAX_SIGNATURE_SCALE}
                  step={5}
                  value={scale}
                  onChange={(event) => setScale(Number.parseInt(event.target.value, 10))}
                  className="w-60 accent-stone-900"
                />
                <Input
                  type="number"
                  aria-label={translateAdminPhrase("Scale (%)")}
                  min={MIN_SIGNATURE_SCALE}
                  max={MAX_SIGNATURE_SCALE}
                  value={scale}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10);
                    if (Number.isFinite(parsed)) {
                      setScale(
                        Math.min(MAX_SIGNATURE_SCALE, Math.max(MIN_SIGNATURE_SCALE, parsed)),
                      );
                    }
                  }}
                  className="w-24"
                />
              </div>
              <p className="text-xs text-stone-500">
                50% to 150% (100% fills the standard signature box on the A4 form).
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(event) => setIsActive(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-stone-300"
              />
              <span>
                <span className="font-medium text-stone-900">
                  {translateAdminPhrase("Active signature")}
                </span>
                <span className="block text-xs text-stone-500">
                  Activating this signature automatically deactivates any other active signature.
                </span>
              </span>
            </label>
          </div>
        </AdminSection>
      </form>
    </div>
  );
}
