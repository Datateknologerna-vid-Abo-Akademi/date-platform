export { summarizeAdminHelpAccess } from "./access";
export {
  ADMIN_HELP_CATALOG,
  buildAdminTourSteps,
  filterHelpEntriesByQuery,
  getAccessibleHelpEntries,
  getAdminHelpEntry,
  getAdminPageKind,
  getAdminSubpageIntro,
  getAdminSubpageSegment,
  getRelatedHelpEntries,
  KNOWN_SUBPAGE_SEGMENTS,
  searchHelpEntries,
} from "./catalog";
export {
  ADMIN_HELP_CONCEPTS,
  ADMIN_HELP_SEARCH_CHIPS,
  ADMIN_HELP_STARTER_PATHS,
  getAccessibleStarterPaths,
} from "./onboarding";
export { buildSpotlightRect, computeTourCardLayout } from "./positioning";
export type {
  AdminHelpAccessCapability,
  AdminHelpAccessSummary,
  AdminHelpConcept,
  AdminHelpEntry,
  AdminHelpMode,
  AdminHelpSearchChip,
  AdminHelpSearchMatch,
  AdminHelpStarterPath,
  AdminHelpStarterStep,
  AdminHelpSubpageIntro,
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
