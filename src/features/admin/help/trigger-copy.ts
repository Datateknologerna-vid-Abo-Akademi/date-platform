import type { SupportedLocale } from "@associations/schema";

export interface AdminHelpTriggerCopy {
  buttonLabel: string;
  buttonTitle: string;
}

export const ADMIN_HELP_TRIGGER_COPY: Record<SupportedLocale, AdminHelpTriggerCopy> = {
  en: {
    buttonLabel: "Help",
    buttonTitle: "Open visual admin help",
  },
  sv: {
    buttonLabel: "Hjälp",
    buttonTitle: "Öppna visuell adminhjälp",
  },
  fi: {
    buttonLabel: "Ohje",
    buttonTitle: "Avaa visuaalinen hallintaohje",
  },
};
