import { BookOpen, Compass, LayoutGrid, Sparkles, X } from "lucide-react";
import * as React from "react";
import type { AdminHelpMode, AdminHelpUiCopy } from "@/features/admin/help";

const TAB_ORDER: readonly AdminHelpMode[] = ["guide", "tour", "start", "directory"];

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
  const tabRefs = React.useRef<Record<AdminHelpMode, HTMLButtonElement | null>>({
    guide: null,
    tour: null,
    start: null,
    directory: null,
  });

  const tabs: Array<{ id: AdminHelpMode; label: string; icon: typeof Compass }> = [
    { id: "guide", label: uiCopy.tabs.guide, icon: BookOpen },
    { id: "tour", label: uiCopy.tabs.tour, icon: Compass },
    { id: "start", label: uiCopy.tabs.start, icon: Sparkles },
    { id: "directory", label: uiCopy.tabs.directory, icon: LayoutGrid },
  ];

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentId: AdminHelpMode,
  ) {
    const idx = TAB_ORDER.indexOf(currentId);
    if (idx < 0) return;
    let nextId: AdminHelpMode | null = null;
    if (event.key === "ArrowRight") {
      nextId = TAB_ORDER[(idx + 1) % TAB_ORDER.length] ?? null;
    } else if (event.key === "ArrowLeft") {
      nextId = TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length] ?? null;
    } else if (event.key === "Home") {
      nextId = TAB_ORDER[0] ?? null;
    } else if (event.key === "End") {
      nextId = TAB_ORDER[TAB_ORDER.length - 1] ?? null;
    }
    if (!nextId) return;
    event.preventDefault();
    onChangeMode(nextId);
    window.requestAnimationFrame(() => {
      tabRefs.current[nextId]?.focus();
    });
  }

  return (
    <div
      className={`flex items-center justify-between gap-2 border-b border-[var(--border)] ${
        compact ? "px-3.5 py-2.5" : "px-4 py-3"
      }`}
    >
      <div
        className="admin-help-modebar max-w-full overflow-x-auto"
        role="tablist"
        aria-label={uiCopy.dialogLabel}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const selected = mode === tab.id;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[tab.id] = node;
              }}
              id={`admin-help-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className="admin-help-mode-tab"
              onClick={() => onChangeMode(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
            >
              <Icon className="admin-help-mode-tab-icon h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
        className="admin-help-close-btn"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
