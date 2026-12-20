import type { AdminHelpEntry } from "./types";

export const COMMUNITY_HELP_ENTRIES: readonly AdminHelpEntry[] = [
  {
    prefix: "/admin/members",
    label: "Members",
    group: "Community",
    summary: {
      en: "Search the member registry, approve pending signups, edit member details, assign staff groups, handle 2FA resets, and run GDPR exports.",
      sv: "Sök i medlemsregistret, godkänn väntande medlemmar, redigera uppgifter, tilldela admingrupper, återställ 2FA och gör GDPR-exporter.",
      fi: "Hae jäsenrekisteristä, hyväksy uusia jäseniä, muokkaa tietoja, määritä ryhmiä, nollaa 2FA ja tee GDPR-vientejä.",
    },
    sections: {
      en: [
        "Search and filter members, then open one member to edit details, groups, permissions, and security actions.",
      ],
      sv: [
        "Sök och filtrera medlemmar, öppna sedan en medlem för att redigera uppgifter, grupper, behörigheter och säkerhetsåtgärder.",
      ],
      fi: [
        "Hae ja suodata jäseniä ja avaa jäsen muokataksesi tietoja, ryhmiä, oikeuksia ja turvatoimia.",
      ],
    },
    tasks: [
      {
        id: "members-approve-new",
        title: {
          en: "Approve pending member registrations",
          sv: "Godkänn väntande medlemsansökningar",
          fi: "Hyväksy odottavat jäsenhakemukset",
        },
        steps: {
          en: [
            "Open Filters and set Status to Pending to list everyone waiting for approval.",
            "Select rows with checkboxes and use the bulk Activate action, or open an individual member to check details and activate.",
          ],
          sv: [
            "Öppna Filter och välj Status: Väntande för att se alla som väntar på godkännande.",
            "Markera rader med kryssrutorna för att aktivera flera på en gång, eller öppna en enskild medlem för att granska uppgifterna och aktivera.",
          ],
          fi: [
            "Avaa Suodattimet ja valitse tilaksi Odottava nähdäksesi hyväksyntää odottavat.",
            "Valitse rivit joukkoaktivointia varten tai avaa yksittäinen jäsen tarkistusta ja aktivointia varten.",
          ],
        },
      },
      {
        id: "members-assign-board",
        title: {
          en: "Grant board/admin access to a member",
          sv: "Ge styrelse- eller adminbehörighet till en medlem",
          fi: "Anna hallitus- tai ylläpito-oikeudet jäsenelle",
        },
        steps: {
          en: [
            "Search for the member and click their row to open their detail page.",
            "Assign the right Staff group (or create/adjust groups under Settings > Groups) and save. Permissions take effect on their next request.",
          ],
          sv: [
            "Sök fram medlemmen och klicka på raden för att öppna detaljsidan.",
            "Tilldela rätt admingrupp (eller hantera grupper under Inställningar > Grupper) och spara. Behörigheterna gäller direkt vid nästa sidladdning.",
          ],
          fi: [
            "Hae jäsen ja avaa hänen tietosivunsa.",
            "Liitä jäsen oikeaan ryhmään (tai muokkaa ryhmiä Asetukset > Ryhmät -sivulla) ja tallenna.",
          ],
        },
      },
      {
        id: "members-security-gdpr",
        title: {
          en: "Help a locked-out member or handle a GDPR request",
          sv: "Hjälp en utelåst medlem eller hantera en GDPR-begäran",
          fi: "Auta lukittua jäsentä tai käsittele GDPR-pyyntö",
        },
        steps: {
          en: [
            "Open the member's detail screen to reset two-factor authentication (2FA), deactivate an account, or export/erase personal data.",
            "You can also use the GDPR lookup panel on the members list when searching by email.",
          ],
          sv: [
            "Öppna medlemmens detaljsida för att återställa tvåfaktorsautentisering (2FA), avaktivera kontot eller exportera/radera personuppgifter.",
            "Du kan även använda GDPR-sökrutan direkt i medlemslistan för att slå upp en e-postadress.",
          ],
          fi: [
            "Avaa jäsenen sivu nollataksesi kaksivaiheisen tunnistautumisen (2FA), poistaaksesi tilin käytöstä tai viedäksesi/poistaaksesi tietoja.",
            "Voit myös käyttää jäsenluettelon GDPR-hakupaneelia sähköpostiosoitteella.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Prefer assigning permissions through Staff groups rather than per-user overrides so board handovers stay clean.",
        "Deactivating a member immediately blocks sign-in without breaking historical event or payment records.",
        "You cannot remove the last active superuser from the system.",
      ],
      sv: [
        "Ge i första hand behörigheter via admingrupper i stället för direkt per användare, så går styrelsebyten smidigt.",
        "Att avaktivera en medlem stoppar inloggning direkt utan att förstöra gammal evenemangs- eller betalningshistorik.",
        "Det går aldrig att ta bort den sista aktiva superanvändaren i systemet.",
      ],
      fi: [
        "Myönnä oikeudet mieluiten ryhmien kautta käyttäjäkohtaisten poikkeusten sijaan hallitusvaihdosten helpottamiseksi.",
        "Jäsenen poistaminen käytöstä estää kirjautumisen heti rikkomatta vanhoja tapahtuma- tai maksutietoja.",
        "Viimeistä aktiivista pääkäyttäjää ei voi poistaa.",
      ],
    },
    permissionsNote: {
      en: "Viewing, creating, editing members, managing groups, resetting 2FA, and GDPR actions each have separate permissions.",
      sv: "Läsning, skapande, redigering, grupphantering, 2FA-återställning och GDPR-åtgärder har separata behörigheter.",
      fi: "Katselu, luonti, muokkaus, ryhmät, 2FA-nollaus ja GDPR-toiminnot hallitaan erillisillä oikeuksilla.",
    },
    keywords: [
      "user",
      "account",
      "approve",
      "activate",
      "2fa",
      "mfa",
      "gdpr",
      "medlem",
      "konto",
      "godkänn",
      "jäsen",
      "tili",
    ],
  },
  {
    prefix: "/admin/membership-types",
    label: "Membership types",
    group: "Community",
    summary: {
      en: "Define the association's membership categories (such as Ordinary, Freshman/Gulis, Supporting, Alumni) and map each type to its permission profile.",
      sv: "Definiera föreningens medlemstyper (t.ex. Ordinarie, Gulis, Stödmedlem, Alumn) och koppla varje typ till dess behörighetsprofil.",
      fi: "Määritä yhdistyksen jäsenyystyypit (esim. Varsinainen, Fuksi, Kannatusjäsen) ja niiden käyttöoikeusprofiilit.",
    },
    sections: {
      en: [
        "Each type maps to a permission profile. Delete is only offered when no members use it.",
      ],
      sv: [
        "Varje typ kopplas till en behörighetsprofil. Borttagning erbjuds bara när inga medlemmar använder typen.",
      ],
      fi: [
        "Jokainen tyyppi liittyy käyttöoikeusprofiiliin. Poistoa tarjotaan vain, kun kukaan jäsen ei käytä tyyppiä.",
      ],
    },
    tasks: [
      {
        id: "membership-types-manage",
        title: {
          en: "Create or update a membership type",
          sv: "Skapa eller uppdatera en medlemstyp",
          fi: "Luo tai päivitä jäsenyystyyppi",
        },
        steps: {
          en: [
            "Click New membership type (or open an existing row), set its name and linked permission profile, and save.",
            "Before deleting an old type, reassign any remaining members to another type first.",
          ],
          sv: [
            "Klicka på Ny medlemstyp (eller öppna en befintlig rad), ange namn och behörighetsprofil och spara.",
            "Innan du kan ta bort en gammal typ behöver eventuella medlemmar först flyttas till en annan typ.",
          ],
          fi: [
            "Napsauta Uusi jäsenyystyyppi (tai avaa olemassa oleva), aseta nimi ja oikeusprofiili ja tallenna.",
            "Siirrä jäsenet toiseen tyyppiin ennen vanhan tyypin poistamista.",
          ],
        },
      },
    ],
    rules: {
      en: ["Delete is disabled while one or more members still reference the membership type."],
      sv: ["Borttagning erbjuds bara när inga medlemmar längre använder medlemstypen."],
      fi: ["Poisto on mahdollista vain, kun yksikään jäsen ei enää käytä tyyppiä."],
    },
    permissionsNote: {
      en: "Requires membership type permissions under Members.",
      sv: "Kräver behörighet för medlemstyper.",
      fi: "Vaatii jäsenyystyyppien hallintaoikeudet.",
    },
    keywords: [
      "ordinary",
      "freshman",
      "gulis",
      "supporting",
      "medlemstyp",
      "ordinarie",
      "jäsenyystyyppi",
    ],
  },
  {
    prefix: "/admin/subscriptions",
    label: "Subscriptions",
    group: "Community",
    summary: {
      en: "Configure membership fee plans (price, duration, renewal rules) that member payments are recorded against.",
      sv: "Konfigurera medlemsavgiftsplaner (pris, giltighetstid och förnyelse) som medlemsbetalningar registreras mot.",
      fi: "Määritä jäsenmaksutilaukset (hinta, kesto ja uusiutuminen), joihin maksut kirjataan.",
    },
    sections: {
      en: ["Plans define price and renewal. Delete is only offered for unused plans."],
      sv: ["Planer anger pris och förnyelse. Borttagning erbjuds bara för oanvända planer."],
      fi: [
        "Tilaukset määrittävät hinnan ja uusiutumisen. Poistoa tarjotaan vain käyttämättömille tilauksille.",
      ],
    },
    tasks: [
      {
        id: "subscriptions-create",
        title: {
          en: "Set up a membership fee plan",
          sv: "Skapa en medlemsavgiftsplan",
          fi: "Luo jäsenmaksutilaus",
        },
        steps: {
          en: [
            "Click New subscription, enter the plan name, price, and validity period, then save.",
            "Record actual member payments against this plan under Payments.",
          ],
          sv: [
            "Klicka på Ny prenumeration, ange namn, pris och giltighetsperiod och spara.",
            "Registrera sedan medlemmarnas betalningar mot planen under Betalningar.",
          ],
          fi: [
            "Napsauta Uusi tilaus, anna nimi, hinta ja voimassaoloaika ja tallenna.",
            "Kirjaa jäsenten maksut tätä tilausta vasten Maksut-sivulla.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Plans that already have recorded payments cannot be deleted; deactivate or create a new plan instead.",
      ],
      sv: [
        "Planer som har registrerade betalningar kan inte raderas; skapa i stället en ny plan för nya avgifter.",
      ],
      fi: ["Tilauksia, joihin on kirjattu maksuja, ei voi poistaa; luo tarvittaessa uusi tilaus."],
    },
    permissionsNote: {
      en: "Requires member subscription permissions.",
      sv: "Kräver behörighet för prenumerationer.",
      fi: "Vaatii tilausten hallintaoikeudet.",
    },
    keywords: ["fee", "plan", "dues", "medlemsavgift", "prenumeration", "jäsenmaksu", "tilaus"],
  },
  {
    prefix: "/admin/payments",
    label: "Payments",
    group: "Community",
    summary: {
      en: "Record and track membership fee payments, validity dates, amounts, and lifetime memberships for individual members.",
      sv: "Registrera och följ upp medlemsbetalningar, giltighetsdatum, belopp och eviga medlemskap för medlemmar.",
      fi: "Kirjaa ja seuraa jäsenmaksuja, voimassaoloaikoja, summia ja elinikäisiä jäsenyyksiä.",
    },
    sections: {
      en: ["Record a payment for a member and plan, then edit dates, amount, or lifetime status."],
      sv: [
        "Registrera en betalning för en medlem och plan och redigera sedan datum, belopp eller livstidsstatus.",
      ],
      fi: [
        "Kirjaa maksu jäsenelle ja tilaukselle ja muokkaa sitten päiviä, summaa tai elinikäisyyttä.",
      ],
    },
    tasks: [
      {
        id: "payments-record",
        title: {
          en: "Record a membership payment",
          sv: "Registrera en medlemsbetalning",
          fi: "Kirjaa jäsenmaksu",
        },
        steps: {
          en: [
            "Click New payment, select the member and subscription plan, and confirm the amount and valid-until date (or Lifetime).",
            "Save to update the member's paid status immediately.",
          ],
          sv: [
            "Klicka på Ny betalning, välj medlem och plan samt bekräfta belopp och giltighetsdatum (eller Livstid).",
            "Spara för att uppdatera medlemmens betalningsstatus direkt.",
          ],
          fi: [
            "Napsauta Uusi maksu, valitse jäsen ja tilaus ja tarkista summa ja päättymispäivä (tai Elinikäinen).",
            "Tallenna päivittääksesi jäsenen maksutilanteen heti.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Use Filters on the payments list to check active, expired, or lifetime memberships quickly.",
      ],
      sv: ["Använd Filter i listan för att snabbt se aktiva, utgångna eller livstidsbetalningar."],
      fi: [
        "Käytä Suodattimia tarkistaaksesi voimassa olevat, vanhentuneet tai elinikäiset maksut.",
      ],
    },
    permissionsNote: {
      en: "Requires member payment permissions.",
      sv: "Kräver behörighet för medlemsbetalningar.",
      fi: "Vaatii maksujen hallintaoikeudet.",
    },
    keywords: ["dues", "paid", "lifetime", "betalning", "medlemsavgift", "maksu"],
  },
  {
    prefix: "/admin/functionaries",
    label: "Functionaries",
    group: "Community",
    summary: {
      en: "Maintain the association's functionary roles, assign members to roles by year/term, and browse member service history.",
      sv: "Hantera föreningens funktionärsposter, tilldela medlemmar uppdrag per år/mandatperiod och se medlemmarnas uppdragshistorik.",
      fi: "Hallitse yhdistyksen toimihenkilörooleja, liitä jäseniä tehtäviin vuosittain ja selaa tehtävähistoriaa.",
    },
    sections: {
      en: ["Manage roles, assignments, and member history in separate sections."],
      sv: ["Hantera roller, uppdrag och medlemshistorik i separata avsnitt."],
      fi: ["Hallitse rooleja, tehtäviä ja jäsenhistoriaa erillisissä osioissa."],
    },
    tasks: [
      {
        id: "functionaries-assign",
        title: {
          en: "Assign a member to a functionary role for the year",
          sv: "Tilldela en medlem en funktionärspost för året",
          fi: "Liitä jäsen toimihenkilötehtävään",
        },
        steps: {
          en: [
            "Check that the role exists on the Roles tab (create it with New role if needed).",
            "Switch to Assignments, click New assignment, pick the member, role, and year/term, and save.",
          ],
          sv: [
            "Kontrollera att posten finns under fliken Roller (skapa den vid behov med Ny roll).",
            "Gå till fliken Uppdrag, klicka på Nytt uppdrag, välj medlem, roll och verksamhetsår och spara.",
          ],
          fi: [
            "Varmista että rooli löytyy Roolit-välilehdeltä (luo uusi tarvittaessa).",
            "Siirry Tehtävät-välilehdelle, napsauta Uusi tehtävä, valitse jäsen, rooli ja vuosi ja tallenna.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Use the History tab to verify a member's past board and committee service across years.",
      ],
      sv: ["Använd fliken Historik för att se en medlems samlade uppdrag genom åren."],
      fi: ["Historia-välilehdeltä näet jäsenen aiemmat tehtävät vuosien varrelta."],
    },
    permissionsNote: {
      en: "Requires functionary role or assignment permissions.",
      sv: "Kräver behörighet för funktionärsroller eller uppdrag.",
      fi: "Vaatii toimihenkilöroolien tai -tehtävien oikeudet.",
    },
    keywords: [
      "official",
      "committee",
      "role",
      "board",
      "funktionär",
      "uppdrag",
      "styrelse",
      "toimihenkilö",
    ],
  },
  {
    prefix: "/admin/alumni",
    label: "Alumni",
    group: "Community",
    summary: {
      en: "Maintain the alumni mailing list recipients and review or sync incoming alumni registration/update submissions.",
      sv: "Hantera mottagare på alumnernas sändlista och granska eller synkronisera inkomna alumnanmälningar och uppdateringar.",
      fi: "Hallitse alumnien postituslistaa ja tarkista tai synkronoi saapuneet alumnilomakkeet.",
    },
    sections: {
      en: [
        "Recipients control the mailing list; submissions can be marked synced or opened for details.",
      ],
      sv: [
        "Mottagare styr sändlistan; inlämningar kan markeras som synkroniserade eller öppnas för detaljer.",
      ],
      fi: [
        "Vastaanottajat hallitsevat postituslistaa; vastaukset voidaan merkitä synkronoiduiksi tai avata tarkempia tietoja varten.",
      ],
    },
    tasks: [
      {
        id: "alumni-process",
        title: {
          en: "Review alumni submissions and keep the mailing list current",
          sv: "Granska alumninlämningar och håll sändlistan uppdaterad",
          fi: "Tarkista alumnivastaukset ja pidä postituslista ajan tasalla",
        },
        steps: {
          en: [
            "Switch to the Submissions tab to inspect new alumni signups or contact updates.",
            "Mark processed entries as synced, and manage active addresses on the Recipients tab.",
          ],
          sv: [
            "Gå till fliken Inskickade för att granska nya alumnanmälningar eller adressändringar.",
            "Markera behandlade rader som synkroniserade och hantera aktiva adresser under fliken Mottagare.",
          ],
          fi: [
            "Siirry Vastaukset-välilehdelle tarkistaaksesi uudet alumnivastaukset.",
            "Merkitse käsitellyt synkronoiduiksi ja hallitse osoitteita Vastaanottajat-välilehdellä.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Only active recipients are included when exporting or syncing the alumni mailing list.",
      ],
      sv: [
        "Endast aktiva mottagare ingår vid export eller synkronisering av alumnernas sändlista.",
      ],
      fi: ["Vain aktiiviset vastaanottajat sisältyvät postituslistaan."],
    },
    permissionsNote: {
      en: "Requires alumni recipient or submission permissions.",
      sv: "Kräver alumnbehörighet för mottagare eller inskickade formulär.",
      fi: "Vaatii alumnivastaanottajien tai -vastausten oikeudet.",
    },
    keywords: ["mailing list", "graduates", "alumn", "sändlista", "alumni", "postituslista"],
  },
  {
    prefix: "/admin/feedback",
    label: "Feedback",
    group: "Community",
    summary: {
      en: "Read submitted member feedback and configure the public feedback form's intro text and email notification recipients.",
      sv: "Läs inskickad feedback och redigera feedbackformulärets inledningstext samt e-postmottagare för aviseringar.",
      fi: "Lue lähetettyä palautetta ja muokkaa palautelomakkeen johdantotekstiä ja sähköpostivastaanottajia.",
    },
    sections: {
      en: ["Review submissions, then adjust intro copy and notification recipients in settings."],
      sv: [
        "Granska inskickad feedback och justera inledningstext och e-postmottagare i inställningarna.",
      ],
      fi: [
        "Tarkista vastaukset ja säädä sitten johdantotekstiä ja ilmoitusten vastaanottajia asetuksissa.",
      ],
    },
    tasks: [
      {
        id: "feedback-settings",
        title: {
          en: "Update who receives feedback notifications",
          sv: "Uppdatera vem som får e-post när feedback skickas in",
          fi: "Päivitä palauteilmoitusten vastaanottajat",
        },
        steps: {
          en: [
            "Switch to the Settings tab in the Feedback section bar.",
            "Update the recipient email addresses (for example after a board handover) and edit the multilingual intro copy, then save.",
          ],
          sv: [
            "Gå till fliken Inställningar i flikraden under Feedback.",
            "Uppdatera mottagaradresserna (t.ex. efter ett styrelsebyte) och eventuell inledningstext och spara.",
          ],
          fi: [
            "Siirry Palaute-osion Asetukset-välilehdelle.",
            "Päivitä vastaanottajien sähköpostiosoitteet (esim. hallitusvaihdoksen jälkeen) ja tallenna.",
          ],
        },
      },
    ],
    rules: {
      en: ["Remember to update notification recipients each year when a new board takes office."],
      sv: ["Kom ihåg att uppdatera e-postmottagarna varje år när en ny styrelse tillträder."],
      fi: ["Muista päivittää ilmoitusten vastaanottajat vuosittain hallitusvaihdoksen yhteydessä."],
    },
    permissionsNote: {
      en: "Viewing submissions and changing feedback settings use separate permissions.",
      sv: "Läsning av inskickad feedback och ändring av inställningar har separata behörigheter.",
      fi: "Palautteiden lukemisella ja asetusten muokkaamisella on erilliset oikeudet.",
    },
    keywords: ["contact", "suggestions", "respons", "feedback", "palaute"],
  },
  {
    prefix: "/admin/harassment",
    label: "Harassment",
    group: "Community",
    summary: {
      en: "Confidentially review submitted harassment reports and maintain the designated harassment contact person recipients.",
      sv: "Granska inkomna trakasserianmälningar konfidentiellt och hantera föreningens trakasseriombud som tar emot aviseringar.",
      fi: "Käsittele häirintäilmoituksia luottamuksellisesti ja hallitse häirintäyhdyshenkilöiden vastaanottajalistaa.",
    },
    sections: {
      en: ["Review reports, and manage contact recipients in the recipients section."],
      sv: ["Granska rapporter och hantera kontaktmottagare i avsnittet för mottagare."],
      fi: ["Tarkista ilmoitukset ja hallitse yhteyshenkilöitä vastaanottajat-osiossa."],
    },
    tasks: [
      {
        id: "harassment-recipients",
        title: {
          en: "Update harassment contact recipients",
          sv: "Uppdatera trakasseriombudens mottagaradresser",
          fi: "Päivitä häirintäyhdyshenkilöiden osoitteet",
        },
        steps: {
          en: [
            "Open the Recipients tab to add or remove designated harassment contact persons.",
            "Verify the list whenever contact persons change so reports always reach the right people.",
          ],
          sv: [
            "Öppna fliken Mottagare för att lägga till eller ta bort föreningens trakasseriombud.",
            "Kontrollera listan vid varje ombudsbyte så att anmälningar alltid når rätt personer.",
          ],
          fi: [
            "Avaa Vastaanottajat-välilehti lisätäksesi tai poistaaksesi häirintäyhdyshenkilöitä.",
            "Tarkista lista aina yhdyshenkilöiden vaihtuessa.",
          ],
        },
      },
    ],
    rules: {
      en: [
        "Treat all report contents as strictly confidential; grant Harassment permissions only to designated contact persons.",
      ],
      sv: [
        "Behandla alla anmälningar strikt konfidentiellt; ge bara utsedda trakasseriombud behörighet till den här appen.",
      ],
      fi: [
        "Käsittele kaikkia ilmoituksia ehdottoman luottamuksellisesti ja myönnä oikeudet vain nimetyille yhdyshenkilöille.",
      ],
    },
    permissionsNote: {
      en: "Strictly isolated under dedicated harassment report and recipient permissions.",
      sv: "Strikt avgränsad bakom egna behörigheter för trakasserirapporter och mottagare.",
      fi: "Tiukasti rajattu omien häirintäilmoitus- ja vastaanottajaoikeuksien taakse.",
    },
    keywords: ["safety", "incident", "ombud", "trakasserier", "trakasseriombud", "häirintä"],
  },
  {
    prefix: "/admin/klotterplanket",
    label: "Klotterplanket",
    group: "Community",
    summary: {
      en: "Moderate posts submitted to Klotterplanket (the association's message wall) and edit or remove inappropriate entries.",
      sv: "Moderera inlägg på Klotterplanket och redigera eller ta bort olämpliga poster.",
      fi: "Moderoi Klotterplanket-seinän viestejä ja muokkaa tai poista asiattomia julkaisuja.",
    },
    sections: {
      en: ["This app appears only when the association enables Klotterplanket."],
      sv: ["Den här appen visas bara när föreningen aktiverar Klotterplanket."],
      fi: ["Tämä sovellus näkyy vain, kun yhdistys ottaa Klotterplanketin käyttöön."],
    },
    tasks: [
      {
        id: "klotterplanket-moderate",
        title: {
          en: "Moderate or remove a wall post",
          sv: "Moderera eller ta bort ett inlägg",
          fi: "Moderoi tai poista viesti",
        },
        steps: {
          en: [
            "Search or scroll the list and open a post to review its content.",
            "Edit visibility/text or use the two-step delete in the Danger zone to remove it.",
          ],
          sv: [
            "Sök eller bläddra i listan och öppna ett inlägg för att granska det.",
            "Ändra synlighet eller använd tvåstegsraderingen i riskzonen för att ta bort det.",
          ],
          fi: [
            "Hae tai selaa luetteloa ja avaa viesti tarkistusta varten.",
            "Muuta näkyvyyttä tai poista viesti vaaravyöhykkeestä.",
          ],
        },
      },
    ],
    rules: {
      en: ["Only enabled for associations whose configuration turns on Klotterplanket."],
      sv: ["Visas bara för föreningar som har Klotterplanket aktiverat i sin konfiguration."],
      fi: ["Käytössä vain yhdistyksillä, jotka ovat ottaneet Klotterplanketin käyttöön."],
    },
    permissionsNote: {
      en: "Requires Klotterplanket moderation permissions.",
      sv: "Kräver behörighet för Klotterplanket.",
      fi: "Vaatii Klotterplanket-oikeudet.",
    },
    keywords: ["wall", "board", "klotter", "klotterplanket", "moderera"],
  },
  {
    prefix: "/admin/lucia",
    label: "Lucia",
    group: "Community",
    summary: {
      en: "Manage Lucia candidates, photos, descriptions, and voting visibility for associations that run a Lucia campaign.",
      sv: "Hantera Luciakandidater, foton, beskrivningar och röstningssynlighet för föreningar med Luciaval.",
      fi: "Hallitse Lucia-ehdokkaita, kuvia, esittelyjä ja äänestyksen näkyvyyttä.",
    },
    sections: {
      en: ["This app appears only when the association enables Lucia."],
      sv: ["Den här appen visas bara när föreningen aktiverar Lucia."],
      fi: ["Tämä sovellus näkyy vain, kun yhdistys ottaa Lucian käyttöön."],
    },
    tasks: [
      {
        id: "lucia-candidate",
        title: {
          en: "Add or update a Lucia candidate",
          sv: "Lägg till eller uppdatera en Luciakandidat",
          fi: "Lisää tai päivitä Lucia-ehdokas",
        },
        steps: {
          en: [
            "Click New candidate, upload the portrait photo, fill in the candidate bio, and save.",
            "Toggle active/published status when the campaign goes live.",
          ],
          sv: [
            "Klicka på Ny kandidat, ladda upp porträttbild, fyll i presentationen och spara.",
            "Aktivera publicering när kampanjen drar igång.",
          ],
          fi: [
            "Napsauta Uusi ehdokas, lataa kuva, täytä esittely ja tallenna.",
            "Aseta julkaistuksi kampanjan alkaessa.",
          ],
        },
      },
    ],
    rules: {
      en: ["Only enabled for associations whose configuration turns on Lucia."],
      sv: ["Visas bara för föreningar som har Lucia aktiverat."],
      fi: ["Käytössä vain yhdistyksillä, joilla Lucia on käytössä."],
    },
    permissionsNote: {
      en: "Requires Lucia candidate permissions.",
      sv: "Kräver behörighet för Luciakandidater.",
      fi: "Vaatii Lucia-ehdokkaiden hallintaoikeudet.",
    },
    keywords: ["candidate", "lucia", "kandidat", "ehdokas"],
  },
];
