import { createFileRoute, Link } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { translateAdminPhrase } from "@/features/admin/copy";

export const Route = createFileRoute("/admin/feature-disabled")({
  component: FeatureDisabledPage,
});

function FeatureDisabledPage() {
  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<Lock className="h-7 w-7" />}
        title="Feature disabled"
        description={translateAdminPhrase(
          "This app is not enabled for this association. Enable it in the association configuration if it should be available here.",
        )}
      />
      <Link
        to="/admin"
        className="inline-flex text-sm font-semibold text-[var(--assoc-link)] hover:underline"
      >
        {translateAdminPhrase("Back to overview")}
      </Link>
    </div>
  );
}
