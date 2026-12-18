import { createFileRoute, notFound } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { LUCIA_HEAD, LuciaLoginGate, LuciaShell } from "@/components/lucia/LuciaShell";
import { getLuciaCandidateFn } from "@/features/lucia/server-fns";
import { toSafeRenderedLuciaUrl } from "@/features/lucia/validation";

export const Route = createFileRoute("/lucia/$slug")({
  loaderDeps: ({ search }) => ({
    assoc:
      typeof (search as { assoc?: string }).assoc === "string"
        ? (search as { assoc?: string }).assoc
        : undefined,
  }),
  loader: async ({ params, deps }) => {
    const data = await getLuciaCandidateFn({
      data: { slug: params.slug, previewAssoc: deps.assoc },
    });
    if (!data.enabled) {
      throw notFound();
    }
    if (data.authenticated && !data.candidate) {
      throw notFound();
    }
    return data;
  },
  head: () => LUCIA_HEAD,
  component: LuciaCandidateDetailPage,
});

function LuciaCandidateDetailPage() {
  const { authenticated, candidate } = Route.useLoaderData();
  const { slug } = Route.useParams();
  const safeImgUrl = toSafeRenderedLuciaUrl(candidate?.imgUrl);
  const safePollUrl = toSafeRenderedLuciaUrl(candidate?.pollUrl);

  return (
    <LuciaShell heading={null} backTo="/lucia/candidates" backLabel="Tillbaka">
      {!authenticated ? (
        <LuciaLoginGate redirectPath={`/lucia/${slug}`} />
      ) : candidate ? (
        <article className="mt-6 space-y-4 text-center">
          {safeImgUrl ? (
            <img
              src={safeImgUrl}
              alt={candidate.title}
              className="mx-auto max-h-[70vh] w-auto max-w-full rounded-[5px] object-contain"
            />
          ) : null}
          <h1 className="text-3xl font-bold text-[#960014] sm:text-4xl">{candidate.title}</h1>
          <RichHtmlContent
            html={candidate.content}
            className="lucia-candidate-content mx-auto max-w-2xl text-xl leading-relaxed"
          />
          {safePollUrl ? (
            <div className="pt-2">
              <a
                href={safePollUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-3xl font-bold text-[#00873E] underline decoration-2 underline-offset-4 transition-colors hover:text-[#00642f]"
              >
                <span>Rösta</span>
                <ExternalLink className="h-5 w-5" />
              </a>
            </div>
          ) : null}
        </article>
      ) : null}
    </LuciaShell>
  );
}
