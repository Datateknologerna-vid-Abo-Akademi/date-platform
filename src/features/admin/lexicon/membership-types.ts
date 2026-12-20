import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "You do not have permission to view membership types.": {
    sv: "Du har inte behörighet att visa medlemstyper.",
    fi: "Sinulla ei ole oikeutta tarkastella jäsenyystyyppejä.",
  },
  "You do not have permission to create membership types.": {
    sv: "Du har inte behörighet att skapa medlemstyper.",
    fi: "Sinulla ei ole oikeutta luoda jäsenyystyyppejä.",
  },
  "Control member-facing permission profiles for polls, archives, and publications.": {
    sv: "Styr medlemmarnas behörighetsprofiler för omröstningar, arkiv och publikationer.",
    fi: "Hallinnoi jäsenten käyttöoikeusprofiileja äänestyksiä, arkistoa ja julkaisuja varten.",
  },
  "Search membership type name": {
    sv: "Sök efter medlemstypens namn",
    fi: "Hae jäsenyystyypin nimellä",
  },
  "All profiles": {
    sv: "Alla profiler",
    fi: "Kaikki profiilit",
  },
  "Profile: {profile}": {
    sv: "Profil: {profile}",
    fi: "Profiili: {profile}",
  },
  "Open a type to change its name or permission profile.": {
    sv: "Öppna en typ för att ändra dess namn eller behörighetsprofil.",
    fi: "Avaa tyyppi muuttaaksesi sen nimeä tai käyttöoikeusprofiilia.",
  },
  "No membership types match these filters": {
    sv: "Inga medlemstyper matchar dessa filter",
    fi: "Yksikään jäsenyystyyppi ei vastaa suodattimia",
  },
  "No membership types yet": {
    sv: "Inga medlemstyper ännu",
    fi: "Ei jäsenyystyyppejä vielä",
  },
  "Create membership types so signup can offer the right member categories.": {
    sv: "Skapa medlemstyper så att registreringen kan erbjuda rätt medlemskategorier.",
    fi: "Luo jäsenyystyyppejä, jotta rekisteröitymisessä voidaan tarjota sopivat jäsenluokat.",
  },
  "{count} type": {
    sv: "{count} typ",
    fi: "{count} tyyppi",
  },
  "{count} types": {
    sv: "{count} typer",
    fi: "{count} tyyppiä",
  },
  "{count} member": {
    sv: "{count} medlem",
    fi: "{count} jäsen",
  },
  "{count} members": {
    sv: "{count} medlemmar",
    fi: "{count} jäsentä",
  },
  types: {
    sv: "typer",
    fi: "tyyppiä",
  },
  "Freshman (Gulnäbb)": {
    sv: "Gulnäbb",
    fi: "Fuksi (Gulnäbb)",
  },
  "Ordinary (Ordinarie)": {
    sv: "Ordinarie medlem",
    fi: "Varsinainen jäsen (Ordinarie)",
  },
  "Supporting (Stödjande)": {
    sv: "Stödjande medlem",
    fi: "Tukijäsen (Stödjande)",
  },
  "Senior (Seniormedlem)": {
    sv: "Seniormedlem",
    fi: "Seniorijäsen (Seniormedlem)",
  },
  "Non-voting (Extra medlem)": {
    sv: "Extra medlem",
    fi: "Äänioikeudeton jäsen (Extra medlem)",
  },
  "Create a member category and choose its permission profile.": {
    sv: "Skapa en medlemskategori och välj dess behörighetsprofil.",
    fi: "Luo jäsenluokka ja valitse sille käyttöoikeusprofiili.",
  },
  "Name and the permission profile that controls member-facing access.": {
    sv: "Namn och den behörighetsprofil som styr åtkomsten för medlemmar.",
    fi: "Nimi ja käyttöoikeusprofiili, joka määrittää jäsenten käyttöoikeudet.",
  },
  "Create membership type": {
    sv: "Skapa medlemstyp",
    fi: "Luo jäsenyystyyppi",
  },
  "A membership type with that name already exists.": {
    sv: "Det finns redan en medlemstyp med det namnet.",
    fi: "Jäsenyystyyppi samalla nimellä on jo olemassa.",
  },
  "Could not create the membership type.": {
    sv: "Det gick inte att skapa medlemstypen.",
    fi: "Jäsenystyypin luominen epäonnistui.",
  },
  "Membership type not found": {
    sv: "Medlemstypen hittades inte",
    fi: "Jäsenyystyyppiä ei löytynyt",
  },
  "This membership type may have been deleted or the link is out of date.": {
    sv: "Medlemstypen kan ha tagits bort eller så är länken gammal.",
    fi: "Jäsenyystyyppi on saatettu poistaa tai linkki on vanhentunut.",
  },
  "The membership type could not be found.": {
    sv: "Medlemstypen kunde inte hittas.",
    fi: "Jäsenyystyyppiä ei löytynyt.",
  },
  "Membership type saved.": {
    sv: "Medlemstypen sparades.",
    fi: "Jäsenyystyyppi tallennettu.",
  },
  "Could not save the membership type.": {
    sv: "Det gick inte att spara medlemstypen.",
    fi: "Jäsenystyypin tallentaminen epäonnistui.",
  },
  "Cannot delete: {count} member still uses this membership type. Reassign them first.": {
    sv: "Det går inte att ta bort: {count} medlem använder fortfarande den här medlemstypen. Tilldela medlemmen en annan typ först.",
    fi: "Poistaminen ei onnistu: {count} jäsen käyttää yhä tätä jäsenyystyyppiä. Siirrä jäsen toiseen tyyppiin ensin.",
  },
  "Cannot delete: {count} members still use this membership type. Reassign them first.": {
    sv: "Det går inte att ta bort: {count} medlemmar använder fortfarande den här medlemstypen. Tilldela medlemmarna en annan typ först.",
    fi: "Poistaminen ei onnistu: {count} jäsentä käyttää yhä tätä jäsenyystyyppiä. Siirrä jäsenet toiseen tyyppiin ensin.",
  },
  "Could not delete the membership type.": {
    sv: "Det gick inte att ta bort medlemstypen.",
    fi: "Jäsenystyypin poistaminen epäonnistui.",
  },
  "{count} member uses this membership type": {
    sv: "{count} medlem använder den här medlemstypen",
    fi: "{count} jäsen käyttää tätä jäsenyystyyppiä",
  },
  "{count} members use this membership type": {
    sv: "{count} medlemmar använder den här medlemstypen",
    fi: "{count} jäsentä käyttää tätä jäsenyystyyppiä",
  },
  "You have view access only. Ask a staff member with membership type change permission to edit this type.":
    {
      sv: "Du har bara läsbehörighet. Be någon med behörighet att ändra medlemstyper att redigera den här typen.",
      fi: "Sinulla on vain lukuoikeus. Pyydä jäsenyystyyppien muokkausoikeuden omaavaa henkilökunnan jäsentä muokkaamaan tätä tyyppiä.",
    },
  "Save membership type": {
    sv: "Spara medlemstyp",
    fi: "Tallenna jäsenyystyyppi",
  },
  "You have view access to this membership type.": {
    sv: "Du har läsbehörighet till den här medlemstypen.",
    fi: "Sinulla on lukuoikeus tähän jäsenyystyyppiin.",
  },
  "Members using this type": {
    sv: "Medlemmar som använder den här typen",
    fi: "Tätä tyyppiä käyttävät jäsenet",
  },
  "This membership type is used by {count} member. Reassign them before deleting it.": {
    sv: "Den här medlemstypen används av {count} medlem. Tilldela medlemmen en annan typ innan du tar bort den.",
    fi: "Tätä jäsenyystyyppiä käyttää {count} jäsen. Siirrä jäsen toiseen tyyppiin ennen poistamista.",
  },
  "This membership type is used by {count} members. Reassign them before deleting it.": {
    sv: "Den här medlemstypen används av {count} medlemmar. Tilldela medlemmarna en annan typ innan du tar bort den.",
    fi: "Tätä jäsenyystyyppiä käyttää {count} jäsentä. Siirrä jäsenet toiseen tyyppiin ennen poistamista.",
  },
  "Deleting a membership type cannot be undone.": {
    sv: "Borttagning av en medlemstyp kan inte ångras.",
    fi: "Jäsenystyypin poistamista ei voi perua.",
  },
  "Delete membership type": {
    sv: "Ta bort medlemstyp",
    fi: "Poista jäsenyystyyppi",
  },
  "Permanently delete this membership type?": {
    sv: "Ta bort den här medlemstypen permanent?",
    fi: "Poistetaanko tämä jäsenyystyyppi pysyvästi?",
  },
  "e.g. Ordinarie medlem, Gulnäbb, Evig SF:are": {
    sv: "t.ex. Ordinarie medlem, Gulnäbb, Evig SF:are",
    fi: "esim. Ordinarie medlem, Gulnäbb, Evig SF:are",
  },
  "Shown in member signup and admin member details.": {
    sv: "Visas vid medlemsregistreringen och i medlemsuppgifterna i administrationen.",
    fi: "Näytetään jäsenen rekisteröitymisessä ja jäsenen tiedoissa hallintapaneelissa.",
  },
  "Archive allowed (with eligibility), members polls only.": {
    sv: "Arkiv tillåtet (med behörighetskrav), endast medlemsomröstningar.",
    fi: "Arkisto sallittu (kelpoisuuden täyttyessä), vain jäsenäänestykset.",
  },
  "Archive allowed, ordinary polls allowed, voting polls with active subscription.": {
    sv: "Arkiv tillåtet, omröstningar för ordinarie medlemmar tillåtna, omröstningar för röstberättigade medlemmar med aktiv prenumeration.",
    fi: "Arkisto sallittu, varsinaisten jäsenten äänestykset sallitaan, äänioikeutettujen jäsenten äänestykset edellyttävät voimassa olevaa tilausta.",
  },
  "Archive denied, members polls only.": {
    sv: "Arkiv ej tillåtet, endast medlemsomröstningar.",
    fi: "Arkistokäyttö estetty, vain jäsenäänestykset.",
  },
  "Archive allowed, members polls only.": {
    sv: "Arkiv tillåtet, endast medlemsomröstningar.",
    fi: "Arkisto sallittu, vain jäsenäänestykset.",
  },
  "Archive and ordinary publications allowed, excluded from ordinary/voting polls.": {
    sv: "Arkiv och vanliga publikationer tillåtna, utesluts från omröstningar för ordinarie och röstberättigade medlemmar.",
    fi: "Arkisto ja tavalliset julkaisut sallitaan, mutta käyttäjä ei voi osallistua varsinaisten tai äänioikeutettujen jäsenten äänestyksiin.",
  },
  "The permission profile controls polls, archive, and publications access for members with this membership type.":
    {
      sv: "Behörighetsprofilen styr åtkomsten till omröstningar, arkiv och publikationer för medlemmar med den här medlemstypen.",
      fi: "Käyttöoikeusprofiili määrittää tätä jäsenyystyyppiä käyttävien jäsenten pääsyn äänestyksiin, arkistoon ja julkaisuihin.",
    },
  "All membership types": {
    sv: "Alla medlemstyper",
    fi: "Kaikki jäsenyystyypit",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
