import type { SupportedLocale } from "@associations/schema";

export interface AdminHelpTriggerCopy {
  buttonLabel: string;
  buttonTitle: string;
  hintTitle: string;
  hintBody: string;
  hintOpenCta: string;
  hintDismissCta: string;
  hintCloseLabel: string;
}

export const ADMIN_HELP_TRIGGER_COPY: Record<SupportedLocale, AdminHelpTriggerCopy> = {
  en: {
    buttonLabel: "Help",
    buttonTitle: "Open admin help and visual tour (shortcut: ?)",
    hintTitle: "Need a hand?",
    hintBody:
      "Click Help or press ? anytime for step-by-step guides, your permissions, and a visual tour of this screen.",
    hintOpenCta: "Open help",
    hintDismissCta: "Got it",
    hintCloseLabel: "Dismiss help hint",
  },
  sv: {
    buttonLabel: "Hjälp",
    buttonTitle: "Öppna adminhjälp och visuell guide (genväg: ?)",
    hintTitle: "Ny här?",
    hintBody:
      "Klicka på Hjälp eller tryck ? när som helst för steg-för-steg-guider, dina behörigheter och en visuell rundtur.",
    hintOpenCta: "Öppna hjälp",
    hintDismissCta: "Uppfattat",
    hintCloseLabel: "Stäng hjälptipset",
  },
  fi: {
    buttonLabel: "Ohje",
    buttonTitle: "Avaa hallintaohje ja visuaalinen opastus (pikanäppäin: ?)",
    hintTitle: "Tarvitsetko apua?",
    hintBody:
      "Klikkaa Ohje tai paina ? milloin tahansa saadaksesi vaiheittaiset ohjeet, oikeutesi ja visuaalisen opastuksen.",
    hintOpenCta: "Avaa ohje",
    hintDismissCta: "Selvä",
    hintCloseLabel: "Sulje ohjevinkki",
  },
};
