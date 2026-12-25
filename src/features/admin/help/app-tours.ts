import appToursData from "./app-tours-data.json";
import type { AdminHelpSubpageIntro, AdminTourStepDefinition } from "./types";

interface AppToursPayload {
  subpageIntros: Readonly<Record<string, Readonly<Record<string, AdminHelpSubpageIntro>>>>;
  tourSteps: Readonly<Record<string, readonly AdminTourStepDefinition[]>>;
}

const payload = appToursData as AppToursPayload;

export const ADMIN_APP_SUBPAGE_INTROS = payload.subpageIntros;
export const ADMIN_APP_TOUR_STEPS = payload.tourSteps;
