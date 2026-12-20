import type { AdminHelpEntry } from "./types";

export const FINANCE_HELP_ENTRIES: readonly AdminHelpEntry[] = [
  {
    prefix: "/admin/expenses",
    label: "Expenses",
    group: "Finance",
    summary: {
      en: "Review member expense claims, verify receipts, collect board approval and treasurer signatures, lock signed claims, and mark payouts as paid.",
      sv: "Granska medlemmars utlägg, kontrollera kvitton, godkänn och signera, lås signerade utlägg och markera utbetalda ersättningar.",
      fi: "Tarkista jäsenten kulukorvaukset, tarkasta kuitit, hyväksy ja allekirjoita, lukitse allekirjoitetut ja merkitse maksetuksi.",
    },
    sections: {
      en: ["Review claims, edit unsigned values, sign or unsign, and lock signed claims."],
      sv: [
        "Granska utlägg, redigera osignerade uppgifter, signera eller avsignera och lås signerade utlägg.",
      ],
      fi: [
        "Tarkista kulukorvaukset, muokkaa allekirjoittamattomia tietoja, allekirjoita tai poista allekirjoitus ja lukitse allekirjoitetut.",
      ],
    },
    tasks: [
      {
        id: "expenses-review-workflow",
        title: {
          en: "Process a submitted expense claim from start to payout",
          sv: "Hantera ett inskickat utlägg från granskning till utbetalning",
          fi: "Käsittele kulukorvaus tarkistuksesta maksuun",
        },
        steps: {
          en: [
            "Open an unpaid claim from the list to inspect the receipts, IBAN, and amounts.",
            "Edit details while the claim is still unsigned if a correction is needed, then mark it Approved (or Rejected with a reason).",
            "Add required board/treasurer signatures, lock the signed claim, and mark it Paid once the bank transfer is sent.",
          ],
          sv: [
            "Öppna ett obetalt utlägg i listan för att kontrollera kvitton, kontonummer och belopp.",
            "Korrigera uppgifter medan utlägget ännu är osignerat om något behöver justeras, och markera det sedan som Godkänt (eller Avslaget med motivering).",
            "Lägg till nödvändiga signaturer, lås det signerade utlägget och markera det som Betalt när banköverföringen är gjord.",
          ],
          fi: [
            "Avaa maksamaton kulukorvaus luettelosta tarkistaaksesi kuitit, tilinumeron ja summat.",
            "Tee tarvittavat korjaukset ennen allekirjoitusta ja merkitse korvaus hyväksytyksi (tai hylätyksi perusteluineen).",
            "Lisää tarvittavat allekirjoitukset, lukitse allekirjoitettu korvaus ja merkitse se maksetuksi tilisiirron jälkeen.",
          ],
        },
      },
      {
        id: "expenses-bulk-and-signatures",
        title: {
          en: "Batch-process claims and manage authorized signers",
          sv: "Masshantera utlägg och hantera signaturer",
          fi: "Käsittele korvauksia erissä ja hallitse allekirjoittajia",
        },
        steps: {
          en: [
            "Use the checkboxes on the claims list to approve, sign, or mark several claims paid in one batch.",
            "Switch to the Signatures section to maintain stored signature profiles used on signed expense PDFs.",
          ],
          sv: [
            "Markera flera rader med kryssrutorna för att godkänna, signera eller markera flera utlägg som betalda samtidigt.",
            "Gå till avsnittet Signaturer för att hantera sparade signaturprofiler som används på utläggs-PDF:er.",
          ],
          fi: [
            "Valitse useita rivejä valintaruuduilla hyväksyäksesi, allekirjoittaaksesi tai merkitäksesi useita korvauksia maksetuksi kerralla.",
            "Hallitse kulukorvaus-PDF:issä käytettäviä allekirjoitusprofiileja Allekirjoitukset-osiossa.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Signed claims cannot have their amounts or details edited unless they are unsigned first.",
        "Once a claim is locked or marked paid, it moves to the Paid archive tab to keep the active queue clean.",
      ],
      sv: [
        "Signerade utlägg kan inte redigeras utan att signaturen först tas bort.",
        "När ett utlägg är låst eller markerat som betalt flyttas det till arkivfliken Betalda så att arbetskön hålls ren.",
      ],
      fi: [
        "Allekirjoitetun kulukorvauksen tietoja ei voi muokata ennen allekirjoituksen poistamista.",
        "Lukitut ja maksetut korvaukset siirtyvät Maksetut-arkistovälilehdelle, jotta työjono pysyy selkeänä.",
      ],
    },
    permissionsNote: {
      en: "Viewing, reviewing, signing, and managing signature profiles are separate permissions so financial duties can be split across roles.",
      sv: "Läsning, granskning, signering och signaturhantering har egna behörigheter så att ekonomiansvaret kan delas upp.",
      fi: "Katselu, tarkistus, allekirjoitus ja allekirjoitusprofiilien hallinta ovat erillisiä oikeuksia vastuunjaon mahdollistamiseksi.",
    },
    keywords: [
      "receipt",
      "reimbursement",
      "treasurer",
      "kvitto",
      "utlägg",
      "kassör",
      "kuitti",
      "kulukorvaus",
      "rahastonhoitaja",
    ],
  },
  {
    prefix: "/admin/billing",
    label: "Billing",
    group: "Finance",
    summary: {
      en: "Configure automated event billing (prices, bank details, reference numbers) and inspect or export issued event invoices.",
      sv: "Konfigurera automatisk evenemangsfakturering (priser, bankuppgifter, referensnummer) och granska eller exportera utfärdade fakturor.",
      fi: "Määritä tapahtumalaskutus (hinnat, pankkitiedot, viitenumerot) ja tarkastele tai vie luotuja laskuja.",
    },
    sections: {
      en: [
        "Configurations hold event pricing. Issued invoices are read-only and can be exported as CSV.",
      ],
      sv: [
        "Konfigurationer innehåller evenemangspriser. Utfärdade fakturor är skrivskyddade och kan exporteras som CSV.",
      ],
      fi: [
        "Asetukset sisältävät tapahtumien hinnat. Laskutetut laskut ovat vain luettavia ja ne voidaan viedä CSV-tiedostoon.",
      ],
    },
    tasks: [
      {
        id: "billing-setup-event",
        title: {
          en: "Attach billing to an event",
          sv: "Koppla fakturering till ett evenemang",
          fi: "Liitä laskutus tapahtumaan",
        },
        steps: {
          en: [
            "Click New billing configuration and choose the event to bill.",
            "Enter the unit price (in cents / euro format shown), due date, IBAN/BIC, and invoice message, then save.",
          ],
          sv: [
            "Klicka på Ny faktureringskonfiguration och välj vilket evenemang som ska faktureras.",
            "Fyll i pris, förfallodatum, bankuppgifter och meddelande på fakturan och spara.",
          ],
          fi: [
            "Napsauta Uusi laskutusasetus ja valitse laskutettava tapahtuma.",
            "Syötä hinta, eräpäivä, pankkitiedot ja laskun viesti ja tallenna.",
          ],
        },
      },
      {
        id: "billing-export-invoices",
        title: {
          en: "Review and export issued invoices",
          sv: "Granska och exportera utfärdade fakturor",
          fi: "Tarkastele ja vie luotuja laskuja",
        },
        steps: {
          en: [
            "Switch to the Invoices page to search by reference number, attendee, or event.",
            "Use the CSV export button to download invoice rows for bookkeeping or bank reconciliation.",
          ],
          sv: [
            "Gå till sidan Fakturor för att söka på referensnummer, deltagare eller evenemang.",
            "Använd CSV-exporten för att ladda ner fakturarader till bokföring eller kontoutdragsavstämning.",
          ],
          fi: [
            "Siirry Laskut-sivulle hakeaksesi viitenumerolla, osallistujalla tai tapahtumalla.",
            "Lataa laskurivit kirjanpitoa tai tiliotteiden täsmäytystä varten CSV-viennillä.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Issued invoices are intentionally read-only to preserve accounting integrity.",
        "Amounts are stored precisely in cents; verify the formatted euro amount before enabling invoicing on a live event.",
      ],
      sv: [
        "Utfärdade fakturor är avsiktligt skrivskyddade för att bevara spårbarheten i bokföringen.",
        "Belopp lagras exakt i cent; kontrollera det visade eurobeloppet innan fakturering aktiveras.",
      ],
      fi: [
        "Muodostetut laskut ovat tarkoituksella vain luettavia kirjanpidon eheyden vuoksi.",
        "Summat tallennetaan sentteinä; tarkista näytetty eurosumma ennen laskutuksen käyttöönottoa.",
      ],
    },
    permissionsNote: {
      en: "Billing configurations and invoice viewing/export use separate permissions.",
      sv: "Faktureringskonfiguration och visning/export av fakturor har separata behörigheter.",
      fi: "Laskutusasetuksilla ja laskujen tarkastelulla/viennillä on erilliset oikeudet.",
    },
    keywords: [
      "invoice",
      "reference",
      "iban",
      "csv",
      "faktura",
      "referens",
      "lasku",
      "viitenumero",
    ],
  },
];
