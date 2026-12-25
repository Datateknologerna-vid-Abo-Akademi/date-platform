import communityTours from "./tours/community.json";
import contentTours from "./tours/content.json";
import financeTours from "./tours/finance.json";
import systemTours from "./tours/system.json";
import workspaceTours from "./tours/workspace.json";
import type { AdminHelpSubpageIntro, AdminTourStepDefinition } from "./types";

interface AppToursPayload {
  subpageIntros: Readonly<Record<string, Readonly<Record<string, AdminHelpSubpageIntro>>>>;
  tourSteps: Readonly<Record<string, readonly AdminTourStepDefinition[]>>;
}

const GROUPS: readonly AppToursPayload[] = [
  workspaceTours as AppToursPayload,
  contentTours as AppToursPayload,
  communityTours as AppToursPayload,
  financeTours as AppToursPayload,
  systemTours as AppToursPayload,
];

export const ADMIN_APP_SUBPAGE_INTROS: Readonly<
  Record<string, Readonly<Record<string, AdminHelpSubpageIntro>>>
> = Object.assign({}, ...GROUPS.map((group) => group.subpageIntros));

export const ADMIN_APP_TOUR_STEPS: Readonly<Record<string, readonly AdminTourStepDefinition[]>> =
  Object.assign({}, ...GROUPS.map((group) => group.tourSteps));
