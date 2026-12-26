import { ChevronDown, ChevronUp, Layers } from "lucide-react";
import { useEffect, useState } from "react";

interface DevAssociationOption {
  id: string;
  name: string;
}

interface DevAssociationsResponse {
  primaryId: string | null;
  associations: DevAssociationOption[];
}

/**
 * Localhost-only floating association switcher rendered only during `pnpm dev`
 * when at least one external association config is loaded. Dead-code eliminated
 * in production builds (`import.meta.env.DEV === false`).
 */
export function DevAssociationSwitcher({
  activeId,
  activeName,
}: {
  activeId: string;
  activeName: string;
}) {
  const [options, setOptions] = useState<DevAssociationOption[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/__dev/associations", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<DevAssociationsResponse>) : null))
      .then((data) => {
        if (
          !cancelled &&
          data &&
          Array.isArray(data.associations) &&
          data.associations.length > 1
        ) {
          setOptions(data.associations);
        }
      })
      .catch(() => {
        // Ignore when not served by Vite dev server.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (options.length <= 1) {
    return null;
  }

  function switchTo(id: string) {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("assoc", id);
    window.location.assign(nextUrl.toString());
  }

  return (
    <div
      data-dev-assoc-switcher=""
      className="fixed right-3 bottom-3 z-[9999] flex flex-col items-end gap-1.5 font-sans text-xs print:hidden"
    >
      {open ? (
        <div
          role="menu"
          aria-label="Switch local association"
          className="min-w-[11rem] overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900/95 p-1 text-zinc-100 shadow-2xl backdrop-blur"
        >
          <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
            Dev Association
          </div>
          {options.map((option) => {
            const isActive = option.id === activeId;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                onClick={() => switchTo(option.id)}
                className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left transition-colors ${
                  isActive
                    ? "bg-amber-400 font-semibold text-zinc-950"
                    : "text-zinc-200 hover:bg-zinc-800"
                }`}
              >
                <span className="truncate">{option.name}</span>
                <span
                  className={`font-mono text-[10px] ${isActive ? "text-zinc-900" : "text-zinc-400"}`}
                >
                  {option.id}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={`Switch local association (current: ${activeId})`}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/90 px-3 py-1.5 font-medium text-zinc-100 shadow-lg backdrop-blur transition-colors hover:bg-zinc-800"
      >
        <Layers className="size-3.5 text-amber-400" aria-hidden="true" />
        <span>{activeName}</span>
        <span className="font-mono text-[10px] text-zinc-400">({activeId})</span>
        {open ? (
          <ChevronDown className="size-3.5 text-zinc-400" aria-hidden="true" />
        ) : (
          <ChevronUp className="size-3.5 text-zinc-400" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
