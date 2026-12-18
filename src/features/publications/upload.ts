import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";

export async function uploadPublicationAsset(file: File, kind: "cover" | "pdf"): Promise<string> {
  const scope = kind === "cover" ? "editor" : "publications";
  const fallbackExt = kind === "cover" ? "jpg" : "pdf";
  const extension = sanitizeUploadExtension(file.name, fallbackExt);
  const relativeKey =
    kind === "cover"
      ? `editor/pub-cover-${crypto.randomUUID()}.${extension}`
      : `publications/issue-${crypto.randomUUID()}.${extension}`;
  const contentType = file.type || (kind === "cover" ? "image/jpeg" : "application/pdf");

  await uploadFileToStorage({
    scope,
    relativeKey,
    contentType,
    file,
    errors: {
      presign: "Could not prepare the file upload.",
      put: "Could not upload the file to storage.",
      finalize: "Could not confirm the file upload.",
    },
  });
  return relativeKey;
}
