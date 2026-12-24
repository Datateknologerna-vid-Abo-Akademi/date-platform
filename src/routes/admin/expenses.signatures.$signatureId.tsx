import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { Eye, FileSignature } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  deleteExpenseSignatureAdminFn,
  getExpenseSignatureAdminFn,
  previewExpenseSignaturePdfFn,
  updateExpenseSignatureAdminFn,
} from "@/features/expenses/server-fns";
import { uploadExpenseSignature } from "@/features/expenses/uploads";
import {
  MAX_SIGNATURE_BYTES,
  MAX_SIGNATURE_SCALE,
  MIN_SIGNATURE_SCALE,
} from "@/features/expenses/validation";

export const Route = createFileRoute("/admin/expenses/signatures/$signatureId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("expenses.signature.view")) return null;
    const signature = await getExpenseSignatureAdminFn({
      data: { signatureId: params.signatureId },
    });
    if (!signature) throw notFound();
    return {
      signature,
      canChange: permissions.has("expenses.signature.change"),
    };
  },
  component: AdminExpenseSignatureDetailPage,
});

function AdminExpenseSignatureDetailPage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();

  if (!data) {
    return <AdminAccessDenied message="You do not have permission to view treasurer signatures." />;
  }

  return (
    <SignatureDetailForm
      signature={data.signature}
      canChange={data.canChange}
      router={router}
      navigate={navigate}
    />
  );
}

type SignatureRecord = NonNullable<Awaited<ReturnType<typeof getExpenseSignatureAdminFn>>>;

function SignatureDetailForm({
  signature,
  canChange,
  router,
  navigate,
}: {
  signature: SignatureRecord;
  canChange: boolean;
  router: ReturnType<typeof useRouter>;
  navigate: ReturnType<typeof useNavigate>;
}) {
  const [name, setName] = React.useState(signature.name);
  const [scale, setScale] = React.useState(signature.scale);
  const [isActive, setIsActive] = React.useState(signature.isActive);
  const [replacementKey, setReplacementKey] = React.useState<string | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [previewing, setPreviewing] = React.useState(false);
  const {
    notice,
    setNotice,
    error,
    setError,
    busy: saving,
    run,
  } = useAdminFormAction({ invalidate: () => router.invalidate() });

  const inUse = signature.claimCount > 0;

  React.useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || inUse) return;
    setError(null);
    if (file.size <= 0 || file.size > MAX_SIGNATURE_BYTES) {
      setError("Signature image must be under 2 MB.");
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Upload a PNG, JPEG, or WebP signature image.");
      return;
    }
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    setLocalPreviewUrl(URL.createObjectURL(file));
    setUploading(true);
    await run(
      async () => {
        const uploaded = await uploadExpenseSignature(file);
        setReplacementKey(uploaded.storageKey);
      },
      {
        trackBusy: false,
        errorMessage: (err) => {
          setReplacementKey(null);
          return err instanceof Error ? err.message : "Could not upload the signature image.";
        },
        onAfter: () => setUploading(false),
      },
    );
  }

  async function previewOnForm() {
    setPreviewing(true);
    await run(
      async () => {
        const result = await previewExpenseSignaturePdfFn({
          data: {
            signatureId: signature.id,
            ...(replacementKey ? { storageKey: replacementKey } : {}),
            scale,
          },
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

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      async () => {
        const result = await updateExpenseSignatureAdminFn({
          data: {
            signatureId: signature.id,
            name,
            ...(replacementKey ? { storageKey: replacementKey } : {}),
            scale: inUse ? signature.scale : scale,
            isActive,
          },
        });
        if (!result.ok) {
          setError(
            result.code === "signature_in_use"
              ? "This signature has already signed claims. Its image and scale are locked."
              : "Could not save the signature.",
          );
          return false;
        }
        setReplacementKey(null);
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? "Signature saved." : null),
        errorMessage: "Could not save the signature.",
      },
    );
  }

  async function handleDelete() {
    await run(
      async () => {
        const result = await deleteExpenseSignatureAdminFn({
          data: { signatureId: signature.id },
        });
        if (!result.ok) {
          setError(
            result.code === "signature_in_use"
              ? "This signature is referenced by signed claims and cannot be deleted."
              : "Could not delete the signature.",
          );
          return;
        }
        await navigate({ to: "/admin/expenses/signatures" });
      },
      { trackBusy: false, errorMessage: "Could not delete the signature." },
    );
  }

  const displayImageUrl = localPreviewUrl ?? signature.imageUrl;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<FileSignature className="h-7 w-7" />}
        title={signature.name}
        literalTitle
        badge={
          <AdminStatusBadge tone={signature.isActive ? "success" : "neutral"}>
            {signature.isActive ? "Active" : "Inactive"}
          </AdminStatusBadge>
        }
        description={`Scale ${signature.scale}% · Used on ${signature.claimCount} ${signature.claimCount === 1 ? "claim" : "claims"} · Updated ${formatAdminDateTime(signature.updatedAt)}`}
        back={<AdminBackLink to="/admin/expenses/signatures" label="Treasurer signatures" />}
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={previewing || uploading}
            onClick={() => void previewOnForm()}
          >
            <Eye className="h-4 w-4" /> {translateAdminPhrase("Preview on form")}
          </Button>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      {inUse ? (
        <AdminNotice tone="info">
          This signature has been used on {signature.claimCount}{" "}
          {signature.claimCount === 1 ? "claim" : "claims"}. Its image, scale, and deletion are
          locked so archived PDFs remain reproducible. You can still rename or activate/deactivate
          it.
        </AdminNotice>
      ) : null}

      <form onSubmit={(event) => void handleSave(event)}>
        <AdminSection
          icon={<FileSignature className="h-4 w-4" />}
          title="Edit signature"
          description="Adjust signature settings and preview the result on a sample reimbursement PDF."
          footer={
            canChange ? (
              <div className="ml-auto flex gap-2">
                <Link to="/admin/expenses/signatures" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving || uploading}>
                  {saving ? "Saving..." : translateAdminPhrase("Save signature")}
                </Button>
              </div>
            ) : null
          }
        >
          <div className="space-y-5">
            <label className="admin-label" htmlFor="sig-edit-name">
              {translateAdminPhrase("Signature name")}
              <Input
                id="sig-edit-name"
                required
                maxLength={100}
                disabled={!canChange}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>

            <div className="space-y-2">
              <span className="admin-label">{translateAdminPhrase("Signature image")}</span>
              {displayImageUrl ? (
                <div className="rounded-lg border border-[var(--border)] bg-white p-4">
                  <img
                    src={displayImageUrl}
                    alt={signature.name}
                    className="max-h-24 max-w-xs object-contain"
                  />
                </div>
              ) : (
                <p className="text-xs text-stone-500">Signature image preview unavailable.</p>
              )}
              {canChange && !inUse ? (
                <label className="admin-label pt-1" htmlFor="sig-edit-file">
                  Replace image
                  <Input
                    id="sig-edit-file"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={uploading || saving}
                    onChange={(event) => void handleFileChange(event)}
                  />
                </label>
              ) : null}
            </div>

            <div className="space-y-2">
              <label className="admin-label" htmlFor="sig-edit-scale">
                {translateAdminPhrase("Scale (%)")}: {scale}%
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  id="sig-edit-scale"
                  type="range"
                  min={MIN_SIGNATURE_SCALE}
                  max={MAX_SIGNATURE_SCALE}
                  step={5}
                  disabled={!canChange || inUse}
                  value={scale}
                  onChange={(event) => setScale(Number.parseInt(event.target.value, 10))}
                  className="w-60 accent-stone-900"
                />
                <Input
                  type="number"
                  aria-label={translateAdminPhrase("Scale (%)")}
                  min={MIN_SIGNATURE_SCALE}
                  max={MAX_SIGNATURE_SCALE}
                  disabled={!canChange || inUse}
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
            </div>

            <label className="flex items-start gap-2.5 text-sm text-stone-700">
              <input
                type="checkbox"
                disabled={!canChange}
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

      {canChange && !inUse ? (
        <AdminDangerZone
          description="Deleting this signature permanently removes its image from storage."
          action={
            <AdminDeleteAction
              label="Delete signature"
              confirmLabel="Delete signature"
              prompt={`Delete signature "${signature.name}"?`}
              disabled={saving || uploading}
              onConfirm={handleDelete}
            />
          }
        />
      ) : null}
    </div>
  );
}
