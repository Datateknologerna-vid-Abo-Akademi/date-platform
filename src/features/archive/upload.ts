import { translateAdminPhrase } from "@/features/admin/copy";
import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";
import { addArchiveDocumentFn } from "./server-fns";

export async function uploadArchiveDocument(
  collection: { id: string; slug: string; collectionType: string },
  file: File,
): Promise<void> {
  const ext = sanitizeUploadExtension(file.name, "pdf");
  const relativeKey = `archive/${collection.slug}/${crypto.randomUUID()}.${ext}`;
  const isPublicFile = collection.collectionType === "public_files";
  const finalized = await uploadFileToStorage({
    scope: isPublicFile ? "archive_public" : "archive",
    relativeKey,
    contentType: file.type || "application/octet-stream",
    file,
    errors: {
      presign: translateAdminPhrase("Could not prepare the document upload."),
      put: translateAdminPhrase("Could not upload the document."),
      finalize: translateAdminPhrase("Could not confirm the document upload."),
    },
  });
  const saved = await addArchiveDocumentFn({
    data: {
      collectionId: collection.id,
      title: file.name,
      storageKey: finalized.storageKey,
    },
  });
  if (!saved.ok) {
    throw new Error(translateAdminPhrase("Could not save the document."));
  }
}
