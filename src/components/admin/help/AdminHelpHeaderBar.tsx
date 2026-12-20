import { BookOpen, Compass, LayoutGrid, X } from "lucide-react";
import type { AdminHelpMode, AdminHelpUiCopy } from "@/features/admin/help";

export function AdminHelpHeaderBar({
  mode,
  onChangeMode,
  onClose,
  uiCopy,
  closeRef,
  compact = false,
}: {
  mode: AdminHelpMode;
  onChangeMode: (next: AdminHelpMode) => void;
  onClose: () => void;
  uiCopy: AdminHelpUiCopy;
  closeRef?: React.RefObject<HTMLButtonElement | null>;
  compact?: boolean;
}) {
  const tabs: Array<{ id: AdminHelpMode; label: string; icon: typeof Compass }> = [
    { id: "tour", label: uiCopy.tabs.tour, icon: Compass },
    { id: "guide", label: uiCopy.tabs.guide, icon: BookOpen },
    { id: "directory", label: uiCopy.tabs.directory, icon: LayoutGrid },
  ];

  return (
    <div
      className={`flex items-center justify-between gap-2 border-b border-[var(--border)] ${
        compact ? "px-4 py-2.5" : "px-5 py-3.5"
      }`}
    >
      <div
        className="admin-help-modebar max-w-full overflow-x-auto"
        role="tablist"
        aria-label={uiCopy.dialogLabel}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mode === tab.id}
              className="admin-help-mode-tab"
              onClick={() => onChangeMode(tab.id)}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label={uiCopy.close}
        className="shrink-0 rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
