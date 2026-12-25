import type { SupportedLocale } from "@associations/schema";

export interface AdminHelpTriggerCopy {
  buttonLabel: string;
  buttonTitle: string;
}

export const ADMIN_HELP_TRIGGER_COPY: Record<SupportedLocale, AdminHelpTriggerCopy> = {
  en: {
    buttonLabel: "Help",
    buttonTitle: "Open admin help and visual tour (shortcut: ?)",
  },
  sv: {
    buttonLabel: "Hjälp",
    buttonTitle: "Öppna adminhjälp och visuell guide (genväg: ?)",
  },
  fi: {
    buttonLabel: "Ohje",
    buttonTitle: "Avaa hallintaohje ja visuaalinen opastus (pikanäppäin: ?)",
  },
};
