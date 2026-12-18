import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";
import { addExamFileFn } from "./server-fns";

export async function uploadExamFile(
  archive: { id: string; slug: string },
  file: File,
): Promise<void> {
  const ext = sanitizeUploadExtension(file.name, "pdf");
  const relativeKey = `exambank/${archive.slug}/${crypto.randomUUID()}.${ext}`;
  const finalized = await uploadFileToStorage({
    scope: "exambank",
    relativeKey,
    contentType: file.type || "application/octet-stream",
    file,
    errors: {
      presign: "Could not prepare the exam upload.",
      put: "Could not upload the exam.",
      finalize: "Could not confirm the exam upload.",
    },
  });
  const saved = await addExamFileFn({
    data: {
      archiveId: archive.id,
      title: file.name,
      storageKey: finalized.storageKey,
    },
  });
  if (!saved.ok) {
    throw new Error("Could not save the exam file.");
  }
}
