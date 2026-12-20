import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "You do not have permission to view navigation.": {
    sv: "Du har inte behörighet att visa navigering.",
    fi: "Sinulla ei ole oikeutta tarkastella navigaatiota.",
  },
  "You do not have permission to add navigation items.": {
    sv: "Du har inte behörighet att lägga till navigeringsobjekt.",
    fi: "Sinulla ei ole oikeutta lisätä navigaatiokohteita.",
  },
  "Choose which links and groups appear in the site header.": {
    sv: "Välj vilka länkar och grupper som visas i webbplatsens sidhuvud.",
    fi: "Valitse, mitkä linkit ja ryhmät näkyvät sivuston ylätunnisteessa.",
  },
  "Add a link or group heading to the site header.": {
    sv: "Lägg till en länk eller grupprubrik i webbplatsens sidhuvud.",
    fi: "Lisää linkki tai ryhmäotsikko sivuston ylätunnisteeseen.",
  },
  "Open an item to edit its labels, destination, audience, and ordering.": {
    sv: "Öppna ett objekt för att redigera dess etiketter, mål, målgrupp och ordning.",
    fi: "Avaa kohde muokataksesi sen nimikkeitä, osoitetta, kohdeyleisöä ja järjestystä.",
  },
  "Add links and groups to build the site header menu.": {
    sv: "Lägg till länkar och grupper för att bygga webbplatsens sidhuvudsmeny.",
    fi: "Lisää linkkejä ja ryhmiä rakentaaksesi sivuston ylätunnisteen valikon.",
  },
  "Navigation items": {
    sv: "Navigeringsobjekt",
    fi: "Navigaatiokohdat",
  },
  "No navigation items match these filters": {
    sv: "Inga navigeringsobjekt matchar dessa filter",
    fi: "Yksikään navigaatiokohde ei vastaa suodattimia",
  },
  "No navigation items yet": {
    sv: "Inga navigeringsobjekt ännu",
    fi: "Ei navigaatiokohteita vielä",
  },
  "Add item": {
    sv: "Lägg till objekt",
    fi: "Lisää kohde",
  },
  "Search label or destination": {
    sv: "Sök etikett eller mål",
    fi: "Hae nimikettä tai osoitetta",
  },
  "Audience: {audience}": {
    sv: "Målgrupp: {audience}",
    fi: "Kohdeyleisö: {audience}",
  },
  "{count} item": {
    sv: "{count} objekt",
    fi: "{count} kohde",
  },
  "{count} items": {
    sv: "{count} objekt",
    fi: "{count} kohdetta",
  },
  "All audiences": {
    sv: "Alla målgrupper",
    fi: "Kaikki kohdeyleisöt",
  },
  Everyone: {
    sv: "Alla",
    fi: "Kaikki",
  },
  "Signed-in visitors": {
    sv: "Inloggade besökare",
    fi: "Kirjautuneet kävijät",
  },
  "Signed-in": {
    sv: "Inloggad",
    fi: "Kirjautunut",
  },
  Item: {
    sv: "Objekt",
    fi: "Kohde",
  },
  Destination: {
    sv: "Mål",
    fi: "Osoite",
  },
  Order: {
    sv: "Ordning",
    fi: "Järjestys",
  },
  "order {order}": {
    sv: "ordning {order}",
    fi: "järjestys {order}",
  },
  "Inside {parent}": {
    sv: "Under {parent}",
    fi: "Ryhmässä {parent}",
  },
  "inside {parent}": {
    sv: "under {parent}",
    fi: "ryhmässä {parent}",
  },
  "Group heading": {
    sv: "Grupprubrik",
    fi: "Ryhmäotsikko",
  },
  items: {
    sv: "objekt",
    fi: "kohdetta",
  },
  "Order must be a whole number.": {
    sv: "Ordningen måste vara ett heltal.",
    fi: "Järjestyksen on oltava kokonaisluku.",
  },
  "Choose a parent outside this item's group.": {
    sv: "Välj ett överordnat objekt utanför objektets grupp.",
    fi: "Valitse yläkohde tämän kohteen ryhmän ulkopuolelta.",
  },
  "This item no longer exists.": {
    sv: "Det här objektet finns inte längre.",
    fi: "Tätä kohdetta ei ole enää olemassa.",
  },
  "Check the labels, order, and destination. Use a complete URL, a site path starting with /, or a fragment starting with #.":
    {
      sv: "Kontrollera etiketter, ordning och mål. Använd en fullständig URL, en webbplatsadress som börjar med / eller ett fragment som börjar med #.",
      fi: "Tarkista nimikkeet, järjestys ja osoite. Käytä täydellistä URL-osoitetta, /-merkillä alkavaa sivustopolkua tai #-merkillä alkavaa fragmenttia.",
    },
  "Could not save this item. Try again.": {
    sv: "Det gick inte att spara objektet. Försök igen.",
    fi: "Kohteen tallentaminen epäonnistui. Yritä uudelleen.",
  },
  "Navigation item not found": {
    sv: "Navigeringsobjektet hittades inte",
    fi: "Navigaatiokohtaa ei löytynyt",
  },
  "This item may have been deleted or the link is out of date.": {
    sv: "Objektet kan ha tagits bort eller så är länken gammal.",
    fi: "Kohde on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Navigation item saved.": {
    sv: "Navigeringsobjektet sparades.",
    fi: "Navigaatiokohde tallennettiin.",
  },
  "Could not update the navigation order.": {
    sv: "Det gick inte att uppdatera navigeringsordningen.",
    fi: "Navigaatiojärjestyksen päivittäminen epäonnistui.",
  },
  "Navigation order updated.": {
    sv: "Navigeringsordningen uppdaterades.",
    fi: "Navigaatiojärjestys päivitettiin.",
  },
  "This item has children or no longer exists. Reload before trying again.": {
    sv: "Objektet har underobjekt eller finns inte längre. Ladda om sidan innan du försöker igen.",
    fi: "Kohteella on alakohteita tai sitä ei ole enää olemassa. Lataa sivu uudelleen ennen kuin yrität uudelleen.",
  },
  "Could not remove this item. Try again.": {
    sv: "Det gick inte att ta bort objektet. Försök igen.",
    fi: "Kohteen poistaminen epäonnistui. Yritä uudelleen.",
  },
  Link: {
    sv: "Länk",
    fi: "Linkki",
  },
  "Labels, parent group, destination, audience, and order.": {
    sv: "Etiketter, föräldragrupp, mål, målgrupp och ordning.",
    fi: "Nimikkeet, yläryhmä, osoite, kohdeyleisö ja järjestys.",
  },
  "You have view access only. Ask a staff member with navigation change permission to edit this item.":
    {
      sv: "Du har bara läsbehörighet. Be någon med behörighet att ändra navigering att redigera det här objektet.",
      fi: "Sinulla on vain lukuoikeus. Pyydä navigaation muokkausoikeuden omaavaa henkilökunnan jäsentä muokkaamaan tätä kohdetta.",
    },
  "Back to navigation": {
    sv: "Tillbaka till navigering",
    fi: "Takaisin navigaatioon",
  },
  "Save item": {
    sv: "Spara objekt",
    fi: "Tallenna kohde",
  },
  "Label preview": {
    sv: "Förhandsvisning av etikett",
    fi: "Nimikkeen esikatselu",
  },
  "Label language": {
    sv: "Etikettspråk",
    fi: "Nimikkeen kieli",
  },
  "{language} label": {
    sv: "{language}-etikett",
    fi: "{language}-nimike",
  },
  "This item has children. Move or delete its children before deleting this item.": {
    sv: "Objektet har underobjekt. Flytta eller ta bort dess underobjekt innan du tar bort objektet.",
    fi: "Kohteella on alakohteita. Siirrä tai poista sen alakohteet ennen tämän kohteen poistamista.",
  },
  "Deleting a navigation item removes it from the site header.": {
    sv: "När ett navigeringsobjekt tas bort försvinner det från webbplatsens sidhuvud.",
    fi: "Navigaatiokohteen poistaminen poistaa sen sivuston ylätunnisteesta.",
  },
  "Delete item": {
    sv: "Ta bort objekt",
    fi: "Poista kohde",
  },
  "Permanently delete this navigation item?": {
    sv: "Ta bort det här navigeringsobjektet permanent?",
    fi: "Poistetaanko tämä navigaatiokohde pysyvästi?",
  },
  "Item label": {
    sv: "Objekts etikett",
    fi: "Kohteen nimike",
  },
  "Label ({language})": {
    sv: "Etikett ({language})",
    fi: "Nimike ({language})",
  },
  "Switch language with the tabs. Swedish is required; English and Finnish are optional.": {
    sv: "Byt språk med flikarna. Svenska är obligatoriskt; engelska och finska är valfria.",
    fi: "Vaihda kieltä välilehdillä. Ruotsi on pakollinen; englanti ja suomi ovat valinnaisia.",
  },
  Parent: {
    sv: "Förälder",
    fi: "Yläkohde",
  },
  "Top level": {
    sv: "Högsta nivå",
    fi: "Ylin taso",
  },
  "Missing parent": {
    sv: "Saknad förälder",
    fi: "Puuttuva yläkohde",
  },
  "Choose a group to place this item inside the menu.": {
    sv: "Välj en grupp för att placera objektet i menyn.",
    fi: "Valitse ryhmä sijoittaaksesi kohteen valikkoon.",
  },
  "Leave blank for a group heading. A group appears when it has visible links.": {
    sv: "Lämna tomt för en grupprubrik. En grupp visas när den har synliga länkar.",
    fi: "Jätä tyhjäksi ryhmäotsikkoa varten. Ryhmä näkyy, kun sillä on näkyviä linkkejä.",
  },
  "Order (lowest first)": {
    sv: "Ordning (lägst först)",
    fi: "Järjestys (pienin ensin)",
  },
  "Items with lower numbers appear first in their group.": {
    sv: "Objekt med lägre nummer visas först i sin grupp.",
    fi: "Pienemmät numerot näkyvät ensin ryhmässään.",
  },
  "Choose who can see this link in the site header.": {
    sv: "Välj vem som kan se länken i webbplatsens sidhuvud.",
    fi: "Valitse, kuka näkee linkin sivuston ylätunnisteessa.",
  },
  "Pages & menu": {
    sv: "Sidor & meny",
    fi: "Sivut & valikko",
  },
  "Pages and menu sections": {
    sv: "Sidor och meny",
    fi: "Sivut ja valikko",
  },
  "Header menu": {
    sv: "Huvudmeny",
    fi: "Päävalikko",
  },
  "Menu placement": {
    sv: "Menyplacering",
    fi: "Valikkosijoittelu",
  },
  "All pages": {
    sv: "Alla sidor",
    fi: "Kaikki sivut",
  },
  "In header menu": {
    sv: "I huvudmenyn",
    fi: "Päävalikossa",
  },
  "Standalone (not in menu)": {
    sv: "Fristående (inte i menyn)",
    fi: "Erillinen (ei valikossa)",
  },
  Standalone: {
    sv: "Fristående",
    fi: "Erillinen",
  },
  "Menu: {menu}": {
    sv: "Meny: {menu}",
    fi: "Valikko: {menu}",
  },
  "Add to header menu": {
    sv: "Lägg till i huvudmenyn",
    fi: "Lisää päävalikkoon",
  },
  "Leave unchecked for a standalone page that is not linked in the header menu.": {
    sv: "Lämna omarkerad för en fristående sida som inte länkas i huvudmenyn.",
    fi: "Jätä valitsematta erilliselle sivulle, jota ei linkitetä päävalikkoon.",
  },
  "Menu label (SV, optional)": {
    sv: "Menyetikett (SV, valfri)",
    fi: "Valikkonimi (SV, valinnainen)",
  },
  "Defaults to the Swedish page title": {
    sv: "Använder sidans svenska titel som standard",
    fi: "Käyttää oletuksena sivun ruotsinkielistä otsikkoa",
  },
  "Added to header menu.": {
    sv: "Tillagd i huvudmenyn.",
    fi: "Lisättiin päävalikkoon.",
  },
  "Could not add this page to the header menu.": {
    sv: "Det gick inte att lägga till sidan i huvudmenyn.",
    fi: "Sivun lisääminen päävalikkoon epäonnistui.",
  },
  "More options": {
    sv: "Fler alternativ",
    fi: "Lisää asetuksia",
  },
  "Edit page": {
    sv: "Redigera sida",
    fi: "Muokkaa sivua",
  },
  "Create page": {
    sv: "Skapa sida",
    fi: "Luo sivu",
  },
  "Linked page": {
    sv: "Länkad sida",
    fi: "Linkitetty sivu",
  },
  "No static page exists at {path} yet.": {
    sv: "Det finns ingen statisk sida på {path} ännu.",
    fi: "Osoitteessa {path} ei ole vielä staattista sivua.",
  },
  "Create it so visitors clicking this menu link see content instead of a 404.": {
    sv: "Skapa den så att besökare som klickar på menylänken ser innehåll istället för 404.",
    fi: "Luo se, jotta linkkiä klikkaavat kävijät näkevät sisällön 404-sivun sijaan.",
  },
  "Page created, but adding it to the header menu failed. You can add it below.": {
    sv: "Sidan skapades, men det gick inte att lägga till den i huvudmenyn. Du kan lägga till den nedan.",
    fi: "Sivu luotiin, mutta sen lisääminen päävalikkoon epäonnistui. Voit lisätä sen alla.",
  },
  "Add links and dropdown groups to build the site header menu.": {
    sv: "Lägg till länkar och rullgardinsgrupper för att bygga webbplatsens huvudmeny.",
    fi: "Lisää linkkejä ja pudotusvalikkoryhmiä rakentaaksesi sivuston ylätunnisteen valikon.",
  },
  "Choose which links and dropdown groups appear in the site header.": {
    sv: "Välj vilka länkar och rullgardinsgrupper som visas i webbplatsens sidhuvud.",
    fi: "Valitse, mitkä linkit ja pudotusvalikkoryhmät näkyvät sivuston ylätunnisteessa.",
  },
  "Item type, labels, destination, parent group, audience, and order.": {
    sv: "Objekttyp, etiketter, mål, föräldragrupp, målgrupp och ordning.",
    fi: "Kohteen tyyppi, nimikkeet, osoite, yläryhmä, kohdeyleisö ja järjestys.",
  },
  "All items": {
    sv: "Alla objekt",
    fi: "Kaikki kohteet",
  },
  "Add sub-item": {
    sv: "Lägg till underobjekt",
    fi: "Lisää alakohta",
  },
  "Adding a sub-item inside {parent}.": {
    sv: "Lägger till ett underobjekt i {parent}.",
    fi: "Lisätään alakohta kohteeseen {parent}.",
  },
  "Choose a page or section...": {
    sv: "Välj en sida eller avdelning...",
    fi: "Valitse sivu tai osio...",
  },
  "Collapse all": {
    sv: "Fäll ihop alla",
    fi: "Sulje kaikki",
  },
  "Drag to reorder": {
    sv: "Dra för att ändra ordning",
    fi: "Vedä järjestääksesi uudelleen",
  },
  "Drop inside": {
    sv: "Släpp inuti",
    fi: "Pudota sisään",
  },
  "Drop inside {group}": {
    sv: "Släpp inuti {group}",
    fi: "Pudota ryhmään {group}",
  },
  "Dropdown group": {
    sv: "Rullgardinsgrupp",
    fi: "Pudotusvalikkoryhmä",
  },
  "Dropdown group heading": {
    sv: "Rubrik för rullgardinsgrupp",
    fi: "Pudotusvalikkoryhmän otsikko",
  },
  "Empty dropdown group: hidden in the public header until sub-items are added.": {
    sv: "Tom rullgardinsgrupp: dold i den publika menyn tills underobjekt läggs till.",
    fi: "Tyhjä pudotusvalikkoryhmä: piilotettu julkisessa ylätunnisteessa kunnes alakohtia lisätään.",
  },
  "Empty group": {
    sv: "Tom grupp",
    fi: "Tyhjä ryhmä",
  },
  "Enter a site path starting with /, a full https:// URL, or a #fragment.": {
    sv: "Ange en sökväg som börjar med /, en fullständig https://-URL eller ett #fragment.",
    fi: "Anna sivuston polku, joka alkaa merkillä /, täysi https://-URL tai #ankkuri.",
  },
  "Expand all": {
    sv: "Expandera alla",
    fi: "Laajenna kaikki",
  },
  "Item type": {
    sv: "Objekttyp",
    fi: "Kohteen tyyppi",
  },
  "No destination URL is needed. Save this group and add sub-items under it so it appears as a dropdown in the site header.":
    {
      sv: "Ingen mål-URL behövs. Spara gruppen och lägg till underobjekt under den så visas den som en rullgardinsmeny i sidhuvudet.",
      fi: "Kohde-URL-osoitetta ei tarvita. Tallenna ryhmä ja lisää sen alle alakohtia, jotta se näkyy pudotusvalikkona sivuston ylätunnisteessa.",
    },
  "Pick an existing static page or built-in section to fill the destination automatically.": {
    sv: "Välj en befintlig statisk sida eller inbyggd avdelning för att fylla i destinationen automatiskt.",
    fi: "Valitse olemassa oleva staattinen sivu tai sisäänrakennettu osio täyttääksesi kohteen automaattisesti.",
  },
  "Quick pick a page or section": {
    sv: "Snabbval av sida eller avdelning",
    fi: "Pikavalinta sivulle tai osiolle",
  },
  "Saving order...": {
    sv: "Sparar ordning...",
    fi: "Tallennetaan järjestystä...",
  },
  "Site sections": {
    sv: "Webbplatsens avdelningar",
    fi: "Sivuston osiot",
  },
  "Static pages": {
    sv: "Statiska sidor",
    fi: "Staattiset sivut",
  },
  empty: {
    sv: "tom",
    fi: "tyhjä",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
