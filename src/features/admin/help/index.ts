export {
  ADMIN_HELP_CATALOG,
  buildAdminTourSteps,
  filterHelpEntriesByQuery,
  getAccessibleHelpEntries,
  getAdminHelpEntry,
  getAdminPageKind,
} from "./catalog";
export { buildSpotlightRect, computeTourCardLayout } from "./positioning";
export type {
  AdminHelpEntry,
  AdminHelpMode,
  AdminHelpTask,
  AdminPageKind,
  AdminTourStepDefinition,
  CardLayout,
  CardPlacement,
  LocalizedList,
  LocalizedText,
  ResolvedTourStep,
  SpotlightRect,
  TourStepPlacement,
} from "./types";
export {
  ADMIN_HELP_UI_COPY,
  type AdminHelpUiCopy,
  COMMON_PAGE_TOUR_STEPS,
  SHELL_TOUR_STEPS,
} from "./ui-copy";
