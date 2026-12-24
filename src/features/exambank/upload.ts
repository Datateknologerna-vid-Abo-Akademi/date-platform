import { uploadScopedAsset } from "@/lib/uploads";
import { addExamFileFn } from "./server-fns";

export async function uploadExamFile(
  archive: { id: string; slug: string },
  file: File,
): Promise<void> {
  const finalized = await uploadScopedAsset({
    scope: "exambank",
    keyPrefix: `exambank/${archive.slug}/`,
    file,
    fallbackExtension: "pdf",
    fallbackContentType: "application/octet-stream",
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
