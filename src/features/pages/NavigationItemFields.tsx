import { FolderTree, Link2 } from "lucide-react";
import * as React from "react";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import type { NavigationTargetSuggestion } from "@/features/pages/navigation-tree";

export type NavigationItemKind = "link" | "group";

export type NavigationItemDraft = {
  kind: NavigationItemKind;
  labelSv: string;
  labelEn: string;
  labelFi: string;
  parentKey: string;
  href: string;
  sortOrder: string;
  membersOnly: boolean;
};

export const EMPTY_NAVIGATION_ITEM_DRAFT: NavigationItemDraft = {
  kind: "link",
  labelSv: "",
  labelEn: "",
  labelFi: "",
  parentKey: "",
  href: "",
  sortOrder: "10",
  membersOnly: false,
};

const LABEL_BY_LANGUAGE: Record<AdminLanguage, "labelSv" | "labelEn" | "labelFi"> = {
  sv: "labelSv",
  en: "labelEn",
  fi: "labelFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export function NavigationItemFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  parentOptions,
  targetSuggestions = [],
  idPrefix = "item",
}: {
  value: NavigationItemDraft;
  onChange: (patch: Partial<NavigationItemDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  parentOptions: Array<{ id: string; labelSv: string; depth: number }>;
  targetSuggestions?: readonly NavigationTargetSuggestion[];
  idPrefix?: string;
}) {
  const labelField = LABEL_BY_LANGUAGE[activeLanguage];
  const shouldFocusHrefRef = React.useRef(false);

  React.useEffect(() => {
    if (value.kind === "link" && shouldFocusHrefRef.current) {
      shouldFocusHrefRef.current = false;
      const input = document.getElementById(`${idPrefix}-href`);
      if (input instanceof HTMLInputElement) {
        input.focus();
      }
    }
  }, [idPrefix, value.kind]);

  const staticPageSuggestions = React.useMemo(
    () => targetSuggestions.filter((item) => item.group === "Static pages"),
    [targetSuggestions],
  );
  const siteSectionSuggestions = React.useMemo(
    () => targetSuggestions.filter((item) => item.group === "Site sections"),
    [targetSuggestions],
  );
  const matchedSuggestionHref = React.useMemo(() => {
    const trimmed = value.href.trim();
    if (!trimmed) return "";
    return targetSuggestions.some((suggestion) => suggestion.href === trimmed) ? trimmed : "";
  }, [targetSuggestions, value.href]);

  function handleKindChange(nextKind: NavigationItemKind) {
    if (nextKind === value.kind) return;
    if (nextKind === "group") {
      onChange({ kind: "group", href: "" });
      return;
    }
    shouldFocusHrefRef.current = true;
    onChange({ kind: "link" });
  }

  function handleQuickPickChange(selectedHref: string) {
    if (!selectedHref) return;
    const suggestion = targetSuggestions.find((item) => item.href === selectedHref);
    const patch: Partial<NavigationItemDraft> = {
      kind: "link",
      href: selectedHref,
    };
    if (suggestion && !value.labelSv.trim()) {
      patch.labelSv = suggestion.label;
    }
    onChange(patch);
  }

  return (
    <div className="space-y-5">
      <div>
        <span className="admin-label">{translateAdminPhrase("Item type")}</span>
        <fieldset
          aria-label={translateAdminPhrase("Item type")}
          className="mt-1.5 inline-flex rounded-lg border border-[var(--border)] bg-stone-100/80 p-1"
        >
          <button
            type="button"
            aria-pressed={value.kind === "link"}
            onClick={() => handleKindChange("link")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              value.kind === "link"
                ? "bg-white text-stone-900 shadow-xs"
                : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            {translateAdminPhrase("Link")}
          </button>
          <button
            type="button"
            aria-pressed={value.kind === "group"}
            onClick={() => handleKindChange("group")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              value.kind === "group"
                ? "bg-white text-stone-900 shadow-xs"
                : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <FolderTree className="h-3.5 w-3.5" />
            {translateAdminPhrase("Dropdown group")}
          </button>
        </fieldset>
        <p className="admin-help">
          {translateAdminPhrase(
            value.kind === "link"
              ? "A link navigates visitors to a page, site section, or external URL."
              : "A dropdown group organizes child links in the header without linking to a URL itself.",
          )}
        </p>
      </div>

      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label
            className="text-xs font-semibold text-[var(--foreground)]"
            htmlFor={`${idPrefix}-label-${activeLanguage}`}
          >
            {translateAdminPhrase("Label ({language})").replace(
              "{language}",
              LANGUAGE_LABEL[activeLanguage],
            )}
          </label>
          <LanguageTabs
            label={translateAdminPhrase("Label language")}
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={onLanguageChange}
            filled={{
              sv: Boolean(value.labelSv.trim()),
              en: Boolean(value.labelEn.trim()),
              fi: Boolean(value.labelFi.trim()),
            }}
          />
        </div>
        <Input
          id={`${idPrefix}-label-${activeLanguage}`}
          required={activeLanguage === "sv"}
          maxLength={255}
          value={value[labelField]}
          onChange={(event) => onChange({ [labelField]: event.target.value })}
          placeholder={
            value.kind === "group"
              ? activeLanguage === "sv"
                ? "Om föreningen"
                : "About us"
              : activeLanguage === "sv"
                ? "Kontakt"
                : "Contact"
          }
        />
        <p className="admin-help">
          {translateAdminPhrase("Swedish is required; English and Finnish are optional.")}
        </p>
      </div>

      {value.kind === "link" ? (
        <div className="space-y-4 rounded-xl border border-[var(--border)] bg-stone-50/50 p-4">
          {targetSuggestions.length > 0 ? (
            <label className="admin-label" htmlFor={`${idPrefix}-target-picker`}>
              {translateAdminPhrase("Quick pick a page or section")}
              <select
                id={`${idPrefix}-target-picker`}
                className="admin-input"
                value={matchedSuggestionHref}
                onChange={(event) => handleQuickPickChange(event.target.value)}
              >
                <option value="">{translateAdminPhrase("Choose a page or section...")}</option>
                {staticPageSuggestions.length > 0 ? (
                  <optgroup label={translateAdminPhrase("Static pages")}>
                    {staticPageSuggestions.map((suggestion) => (
                      <option key={suggestion.href} value={suggestion.href}>
                        {suggestion.label} ({suggestion.href})
                        {suggestion.published === false
                          ? ` - ${translateAdminPhrase("Draft")}`
                          : ""}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {siteSectionSuggestions.length > 0 ? (
                  <optgroup label={translateAdminPhrase("Site sections")}>
                    {siteSectionSuggestions.map((suggestion) => (
                      <option key={suggestion.href} value={suggestion.href}>
                        {translateAdminPhrase(suggestion.label)} ({suggestion.href})
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
              <span className="admin-help">
                {translateAdminPhrase(
                  "Pick an existing static page or built-in section to fill the destination automatically.",
                )}
              </span>
            </label>
          ) : null}

          <label className="admin-label" htmlFor={`${idPrefix}-href`}>
            {translateAdminPhrase("Destination")}
            <Input
              id={`${idPrefix}-href`}
              maxLength={2048}
              value={value.href}
              onChange={(event) => onChange({ href: event.target.value })}
              placeholder="/pages/example or https://example.org"
            />
            <span className="admin-help">
              {translateAdminPhrase(
                "Enter a site path starting with /, a full https:// URL, or a #fragment.",
              )}
            </span>
          </label>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-3 text-xs text-stone-600">
          <p className="font-semibold text-stone-800">
            {translateAdminPhrase("Dropdown group heading")}
          </p>
          <p className="mt-1">
            {translateAdminPhrase(
              "No destination URL is needed. Save this group and add sub-items under it so it appears as a dropdown in the site header.",
            )}
          </p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-parent`}>
          {translateAdminPhrase("Parent")}
          <select
            id={`${idPrefix}-parent`}
            className="admin-input"
            value={value.parentKey}
            onChange={(event) => onChange({ parentKey: event.target.value })}
          >
            <option value="">{translateAdminPhrase("Top level")}</option>
            {value.parentKey && !parentOptions.some((option) => option.id === value.parentKey) ? (
              <option value={value.parentKey}>{translateAdminPhrase("Missing parent")}</option>
            ) : null}
            {parentOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {"\u00a0\u00a0".repeat(option.depth)}
                {option.labelSv}
              </option>
            ))}
          </select>
          <span className="admin-help">
            {translateAdminPhrase("Choose a group to place this item inside the menu.")}
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-audience`}>
          {translateAdminPhrase("Audience")}
          <select
            id={`${idPrefix}-audience`}
            className="admin-input"
            value={value.membersOnly ? "signed-in" : "everyone"}
            onChange={(event) => onChange({ membersOnly: event.target.value === "signed-in" })}
          >
            <option value="everyone">{translateAdminPhrase("Everyone")}</option>
            <option value="signed-in">{translateAdminPhrase("Signed-in visitors")}</option>
          </select>
          <span className="admin-help">
            {translateAdminPhrase("Choose who can see this link in the site header.")}
          </span>
        </label>
      </div>

      <div className="sm:max-w-xs">
        <label className="admin-label" htmlFor={`${idPrefix}-order`}>
          {translateAdminPhrase("Order (lowest first)")}
          <Input
            id={`${idPrefix}-order`}
            type="number"
            step={1}
            min={-2147483648}
            max={2147483647}
            required
            value={value.sortOrder}
            onChange={(event) => onChange({ sortOrder: event.target.value })}
          />
          <span className="admin-help">
            {translateAdminPhrase("Items with lower numbers appear first in their group.")}
          </span>
        </label>
      </div>
    </div>
  );
}
