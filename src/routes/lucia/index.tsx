import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { LUCIA_HEAD, LuciaShell } from "@/components/lucia/LuciaShell";
import { getLuciaIndexStateFn } from "@/features/lucia/server-fns";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/lucia/")({
  loaderDeps: ({ search }) => ({
    assoc:
      typeof (search as { assoc?: string }).assoc === "string"
        ? (search as { assoc?: string }).assoc
        : undefined,
  }),
  loader: async ({ deps }) => {
    const data = await getLuciaIndexStateFn({ data: { previewAssoc: deps.assoc } });
    if (!data.enabled) {
      throw notFound();
    }
    return data;
  },
  head: () => LUCIA_HEAD,
  component: LuciaIndexPage,
});

function LuciaIndexPage() {
  const { association } = rootRouteApi.useLoaderData();
  const luciaImageUrl = association.branding.luciaImageUrl;
  return (
    <LuciaShell>
      <div className="mt-6 space-y-6">
        <Link
          to="/lucia/candidates"
          className="inline-block text-2xl font-bold text-[#00873E] underline decoration-2 underline-offset-4 transition-colors hover:text-[#00642f] sm:text-3xl"
        >
          Kandidaterna
        </Link>

        {luciaImageUrl ? (
          <div className="flex justify-center py-2">
            <img
              src={luciaImageUrl}
              alt="Lucia"
              className="lucia-wobble max-h-[52vh] w-auto rounded-[5px] shadow-md"
            />
          </div>
        ) : null}

        <blockquote className="mx-auto max-w-xl text-2xl font-bold leading-relaxed sm:text-3xl">
          Sankta Lucia, ljusklara hägring, sprid i vår vinternatt ljus av din fägring.
          <br />
          {"// Drömmar med vingesus, undret oss sia, tänd dina vita ljus, Sankta Lucia. //"}
        </blockquote>
      </div>
    </LuciaShell>
  );
}
