import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { LUCIA_HEAD, LuciaLoginGate, LuciaShell } from "@/components/lucia/LuciaShell";
import { listLuciaCandidatesFn } from "@/features/lucia/server-fns";
import { toSafeRenderedLuciaUrl } from "@/features/lucia/validation";

export const Route = createFileRoute("/lucia/candidates")({
  loaderDeps: ({ search }) => ({
    assoc:
      typeof (search as { assoc?: string }).assoc === "string"
        ? (search as { assoc?: string }).assoc
        : undefined,
  }),
  loader: async ({ deps }) => {
    const data = await listLuciaCandidatesFn({ data: { previewAssoc: deps.assoc } });
    if (!data.enabled) {
      throw notFound();
    }
    return data;
  },
  head: () => LUCIA_HEAD,
  component: LuciaCandidatesPage,
});

function LuciaCandidatesPage() {
  const { authenticated, candidates } = Route.useLoaderData();

  return (
    <LuciaShell heading={authenticated ? "Kandidater" : null} backTo="/lucia" backLabel="Tillbaka">
      {!authenticated ? (
        <LuciaLoginGate redirectPath="/lucia/candidates" />
      ) : candidates.length === 0 ? (
        <p className="mt-8 py-8 text-center text-2xl font-bold">
          Inga publicerade luciakandidater ännu.
        </p>
      ) : (
        <div className="mt-8 space-y-12">
          {candidates.map((candidate) => {
            const safeImgUrl = toSafeRenderedLuciaUrl(candidate.imgUrl);
            return (
              <article key={candidate.id} className="space-y-3 text-center">
                {safeImgUrl ? (
                  <Link
                    to="/lucia/$slug"
                    params={{ slug: candidate.slug }}
                    className="inline-block"
                  >
                    <img
                      src={safeImgUrl}
                      alt={candidate.title}
                      className="mx-auto max-h-[70vh] w-auto max-w-full rounded-[5px] object-contain"
                    />
                  </Link>
                ) : null}
                <h2 className="text-3xl font-bold">
                  <Link
                    to="/lucia/$slug"
                    params={{ slug: candidate.slug }}
                    className="text-[#00873E] transition-colors hover:text-[#00642f] hover:underline"
                  >
                    {candidate.title}
                  </Link>
                </h2>
              </article>
            );
          })}
        </div>
      )}
    </LuciaShell>
  );
}
