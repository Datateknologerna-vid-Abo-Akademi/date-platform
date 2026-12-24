import { uploadScopedAsset } from "@/lib/uploads";

export async function uploadPublicationAsset(file: File, kind: "cover" | "pdf"): Promise<string> {
  const isCover = kind === "cover";
  const finalized = await uploadScopedAsset({
    scope: isCover ? "editor" : "publications",
    keyPrefix: isCover ? "editor/pub-cover-" : "publications/issue-",
    file,
    fallbackExtension: isCover ? "jpg" : "pdf",
    fallbackContentType: isCover ? "image/jpeg" : "application/pdf",
    errors: {
      presign: "Could not prepare the file upload.",
      put: "Could not upload the file to storage.",
      finalize: "Could not confirm the file upload.",
    },
  });
  return finalized.storageKey;
}
