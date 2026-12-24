import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Calendar, Upload } from "lucide-react";
import * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { extractDominantColorFromImageFile } from "@/features/events/dominant-color";
import { createAdminEventFn } from "@/features/events/server-fns";
import { prepareCoverOrBackgroundImage } from "@/lib/image-processing";
import { uploadFileToStorage } from "@/lib/uploads";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

export const Route = createFileRoute("/admin/events/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const dates = defaultDates();
    return {
      canAddEvent: permissions.has("events.event.add"),
      canPublishEvent: permissions.has("events.event.publish"),
      defaultStartDate: dates.startDate,
      defaultEndDate: dates.endDate,
    };
  },
  component: AdminEventNewPage,
});

function defaultDates() {
  const start = Date.now() + 7 * 86_400_000;
  return {
    startDate: toAdminDateTimeInput(new Date(start)),
    endDate: toAdminDateTimeInput(new Date(start + 4 * 3_600_000)),
  };
}

function AdminEventNewPage() {
  const { canAddEvent, canPublishEvent, defaultStartDate, defaultEndDate } = Route.useLoaderData();
  const navigate = useNavigate();
  const [slug, setSlug] = React.useState("");
  const [titleSv, setTitleSv] = React.useState("");
  const [contentSv, setContentSv] = React.useState("");
  const [startDate, setStartDate] = React.useState(defaultStartDate);
  const [endDate, setEndDate] = React.useState(defaultEndDate);
  const [capacity, setCapacity] = React.useState("0");
  const [allowCancelling, setAllowCancelling] = React.useState(true);
  const [publishImmediately, setPublishImmediately] = React.useState(false);
  const [backgroundImageKey, setBackgroundImageKey] = React.useState("");
  const [backgroundImageLayout, setBackgroundImageLayout] = React.useState<"full" | "sides">(
    "full",
  );
  const [backgroundImageColor, setBackgroundImageColor] = React.useState("");
  const [uploadingImage, setUploadingImage] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleImageFile(eventChange: React.ChangeEvent<HTMLInputElement>) {
    const file = eventChange.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    setError(null);
    try {
      const prepared = await prepareCoverOrBackgroundImage(file, 1920);
      const uploadFile = prepared.file;
      const extension = uploadFile.name.includes(".")
        ? uploadFile.name.split(".").pop()?.toLowerCase()
        : "jpg";
      const relativeKey = `editor/event-${crypto.randomUUID()}.${extension ?? "jpg"}`;
      const [, dominantColor] = await Promise.all([
        uploadFileToStorage({
          scope: "editor",
          relativeKey,
          contentType: uploadFile.type || "image/jpeg",
          file: uploadFile,
          errors: {
            presign: translateAdminPhrase("Could not prepare the image upload."),
            put: translateAdminPhrase("Could not upload the image to storage."),
            finalize: translateAdminPhrase("Could not confirm the image upload."),
          },
        }),
        extractDominantColorFromImageFile(uploadFile),
      ]);
      setBackgroundImageKey(relativeKey);
      setBackgroundImageColor(dominantColor ?? "");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : translateAdminPhrase("Could not upload image."),
      );
    } finally {
      setUploadingImage(false);
      eventChange.target.value = "";
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const startIso = helsinkiLocalToIso(startDate);
    const endIso = helsinkiLocalToIso(endDate);
    const start = startIso ? new Date(startIso) : new Date(Number.NaN);
    const end = endIso ? new Date(endIso) : new Date(Number.NaN);
    if (
      !startIso ||
      !endIso ||
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end <= start
    ) {
      setError(
        translateAdminPhrase("Choose a valid start and end time. The end must be after the start."),
      );
      return;
    }
    setBusy(true);
    try {
      const result = await createAdminEventFn({
        data: {
          slug,
          titleSv,
          contentSv,
          eventDateStart: startIso,
          eventDateEnd: endIso,
          signUpEnabled: true,
          signUpMaxParticipants: Number.parseInt(capacity, 10) || 0,
          signUpCancelling: allowCancelling,
          backgroundImageKey: backgroundImageKey.trim() || null,
          backgroundImageLayout,
          backgroundImageColor:
            backgroundImageKey.trim() && backgroundImageColor ? backgroundImageColor : null,
          publishImmediately: canPublishEvent ? publishImmediately : false,
        },
      });
      await navigate({ to: "/admin/events/$eventId", params: { eventId: result.id } });
    } catch {
      setError(
        translateAdminPhrase(
          "Could not create the event. Check that the slug is unique and review the required fields.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  if (!canAddEvent) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Workspace"
          icon={<Calendar className="h-7 w-7" />}
          title="New event"
          back={
            <Link
              to="/admin/events"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All events")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to create events.")}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<Calendar className="h-7 w-7" />}
        title="New event"
        description="Create the event first, then shape registration, translations, and presentation on the event page."
        back={
          <Link
            to="/admin/events"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All events")}
          </Link>
        }
      />

      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}

      <form onSubmit={submit}>
        <AdminSection
          icon={<Calendar className="h-4 w-4" />}
          title="Event details"
          description="Name, schedule, capacity, and the public description."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/events" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? translateAdminPhrase("Creating...") : translateAdminPhrase("Create event")}
              </Button>
            </div>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="admin-label" htmlFor="new-event-title">
              {translateAdminPhrase("Title")}
              <Input
                id="new-event-title"
                required
                maxLength={255}
                value={titleSv}
                onChange={(event) => setTitleSv(event.target.value)}
                placeholder={translateAdminPhrase("Årsfest 2027")}
              />
            </label>
            <label className="admin-label" htmlFor="new-event-slug">
              {translateAdminPhrase("Slug")}
              <Input
                id="new-event-slug"
                required
                minLength={2}
                maxLength={120}
                pattern="[a-z0-9-]+"
                title={translateAdminPhrase("Lowercase letters, digits, and hyphens")}
                value={slug}
                onChange={(event) => setSlug(event.target.value.toLowerCase())}
                placeholder="arsfest-2027"
              />
              <span className="admin-help">
                {translateAdminPhrase("Lowercase letters, digits, and hyphens.")}
              </span>
            </label>
            <label className="admin-label" htmlFor="new-event-start">
              {translateAdminPhrase("Starts")}
              <DateTimePicker
                variant="admin"
                id="new-event-start"
                required
                value={startDate}
                onChange={setStartDate}
              />
            </label>
            <label className="admin-label" htmlFor="new-event-end">
              {translateAdminPhrase("Ends")}
              <DateTimePicker
                variant="admin"
                id="new-event-end"
                required
                value={endDate}
                onChange={setEndDate}
              />
            </label>
            <label className="admin-label" htmlFor="new-event-capacity">
              {translateAdminPhrase("Capacity")}
              <Input
                id="new-event-capacity"
                type="number"
                min={0}
                value={capacity}
                onChange={(event) => setCapacity(event.target.value)}
              />
              <span className="admin-help">
                {translateAdminPhrase("0 means no capacity limit.")}
              </span>
            </label>
            <label className="admin-label" htmlFor="new-event-background-layout">
              {translateAdminPhrase("Background layout")}
              <select
                id="new-event-background-layout"
                value={backgroundImageLayout}
                onChange={(event) =>
                  setBackgroundImageLayout(event.target.value as "full" | "sides")
                }
                className="admin-input"
              >
                <option value="full">{translateAdminPhrase("Full background")}</option>
                <option value="sides">{translateAdminPhrase("Image on the sides")}</option>
              </select>
            </label>
          </div>
          <div className="mt-4">
            <label className="admin-label" htmlFor="new-event-background">
              {translateAdminPhrase("Background image key")}
              <div className="space-y-2">
                <Input
                  id="new-event-background"
                  value={backgroundImageKey}
                  onChange={(event) => setBackgroundImageKey(event.target.value)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingImage
                      ? translateAdminPhrase("Uploading...")
                      : translateAdminPhrase("Upload image")}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="sr-only"
                      disabled={uploadingImage}
                      onChange={(event) => void handleImageFile(event)}
                    />
                  </label>
                  {backgroundImageKey ? (
                    <button
                      type="button"
                      className="text-xs font-medium text-stone-500 hover:text-red-700"
                      onClick={() => {
                        setBackgroundImageKey("");
                        setBackgroundImageColor("");
                      }}
                    >
                      {translateAdminPhrase("Clear image")}
                    </button>
                  ) : null}
                </div>
              </div>
              <span className="admin-help">
                {translateAdminPhrase(
                  "Upload an image or enter a B2 object key (e.g. events/2027/arsfest.jpg).",
                )}
              </span>
            </label>
          </div>
          <div className="mt-4">
            <CkeditorField
              name="contentSv"
              label={translateAdminPhrase("Description")}
              value={contentSv}
              onChange={setContentSv}
              minHeight={240}
            />
            <p className="admin-help">
              {translateAdminPhrase(
                "Swedish description. English and Finnish translations can be added on the event page.",
              )}
            </p>
          </div>
          <div className="mt-4 space-y-3">
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={allowCancelling}
                onChange={(event) => setAllowCancelling(event.target.checked)}
              />
              {translateAdminPhrase("Allow self-service cancelling")}
            </label>
            {canPublishEvent ? (
              <div>
                <label className="flex items-center gap-2 text-sm text-stone-700">
                  <input
                    type="checkbox"
                    checked={publishImmediately}
                    onChange={(event) => setPublishImmediately(event.target.checked)}
                  />

                  {translateAdminPhrase("Publish immediately")}
                </label>
                <p className="admin-help">
                  {translateAdminPhrase(
                    "Leave unchecked to save the event as a draft and publish it from the event page.",
                  )}
                </p>
              </div>
            ) : (
              <p className="admin-help">
                {translateAdminPhrase(
                  "The event is saved as a draft until someone with publish permission publishes it.",
                )}
              </p>
            )}
          </div>
        </AdminSection>
      </form>
    </div>
  );
}
