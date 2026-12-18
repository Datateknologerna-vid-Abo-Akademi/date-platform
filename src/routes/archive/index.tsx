import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { Archive, FileText, Images } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { m } from "@/paraglide/messages";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/archive/")({
  loader: async ({ parentMatchPromise }) => {
    const parentMatch = await parentMatchPromise;
    const features = parentMatch?.loaderData?.association.features;
    if (features && !features.archive && !features.exambank && !features.gallery) {
      throw notFound();
    }
    return null;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Arkiv", en: "Archive", fi: "Arkisto" }, matches),
  component: ArchiveHubPage,
});

const root = getRouteApi("__root__");
function ArchiveHubPage() {
  const {
    association: { features },
  } = root.useLoaderData();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
        <Archive className="h-6 w-6" />
        {m.archive_title()}
      </h1>

      <div className="grid gap-4 sm:grid-cols-3">
        {features.archive && (
          <Link to="/archive/documents">
            <Card className="h-full transition-colors hover:border-[var(--assoc-link)]">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileText className="h-4 w-4" />
                  {m.archive_documents_title()}
                </CardTitle>
                <CardDescription>{m.archive_documents_desc()}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        )}

        {features.exambank && (
          <Link to="/archive/exams">
            <Card className="h-full transition-colors hover:border-[var(--assoc-link)]">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileText className="h-4 w-4" />
                  {m.archive_exams_title()}
                </CardTitle>
                <CardDescription>{m.archive_exams_desc()}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        )}

        {features.gallery && (
          <Link to="/gallery">
            <Card className="h-full transition-colors hover:border-[var(--assoc-link)]">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Images className="h-4 w-4" />
                  {m.archive_photos_title()}
                </CardTitle>
                <CardDescription>{m.archive_photos_desc()}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        )}
      </div>

      {features.archive && (
        <Card>
          <CardContent className="pt-5 text-sm text-[var(--muted-foreground)]">
            {m.archive_access_notice()}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
