import { Check } from "lucide-react";
import { translateAdminPhrase } from "@/features/admin/copy";
import { cn } from "@/lib/utils";

export type AdminLanguage = "sv" | "en" | "fi";

export const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

export const ADMIN_LANGUAGE_CODES: Record<AdminLanguage, string> = {
  sv: "SV",
  en: "EN",
  fi: "FI",
};

const LABELS: Record<AdminLanguage, string> = {
  sv: "Svenska",
  en: "English",
  fi: "Suomi",
};

export function LanguageTabs({
  languages = ["sv", "en", "fi"],
  active,
  onChange,
  filled,
  className,
  label = translateAdminPhrase("Language"),
}: {
  languages?: AdminLanguage[];
  active: AdminLanguage;
  onChange: (language: AdminLanguage) => void;
  filled?: Partial<Record<AdminLanguage, boolean>>;
  className?: string;
  label?: string;
}) {
  return (
    <div
      data-admin-tour="language-tabs"
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg border border-stone-200 bg-stone-100 p-0.5",
        className,
      )}
      role="tablist"
      aria-label={label}
    >
      {languages.map((language) => {
        const selected = active === language;
        return (
          <button
            key={language}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(language)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors",
              selected
                ? "bg-white text-stone-900 shadow-sm"
                : "text-stone-500 hover:text-stone-800",
            )}
          >
            {LABELS[language]}
            {filled?.[language] ? (
              <Check className={cn("h-3 w-3", selected ? "text-emerald-600" : "text-stone-400")} />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
