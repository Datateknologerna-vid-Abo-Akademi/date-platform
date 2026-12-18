import { getRouteApi } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { m } from "@/paraglide/messages";

const rootRouteApi = getRouteApi("__root__");

export function BackupCodeDownload({ codes }: { codes: string[] }) {
  const { association } = rootRouteApi.useLoaderData();
  if (!codes.length) return null;
  function download() {
    const blob = new Blob([`${codes.join("\n")}\n`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${association.id}-backup-codes.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <Button type="button" variant="outline" onClick={download}>
      {m.auth_download_codes()}
    </Button>
  );
}
