import { defineAdminPhrases, splitAdminPhrases } from "../copy/phrases";

const PHRASES = defineAdminPhrases({
  "Collection type": {
    sv: "Samlingstyp",
    fi: "Kokoelmatyyppi",
  },
  "Collection saved.": {
    sv: "Samlingen sparades.",
    fi: "Kokoelma tallennettu.",
  },
  "Create collection": {
    sv: "Skapa samling",
    fi: "Luo kokoelma",
  },
  "Save collection": {
    sv: "Spara samling",
    fi: "Tallenna kokoelma",
  },
  "Public files": {
    sv: "Offentliga filer",
    fi: "Julkiset tiedostot",
  },
  Hidden: {
    sv: "Dold",
    fi: "Piilotettu",
  },
  Visible: {
    sv: "Synlig",
    fi: "Näkyvä",
  },
  "Freshman access": {
    sv: "Gulisåtkomst",
    fi: "Ensimmäisen vuoden opiskelijoiden käyttöoikeus",
  },
  "Hide from freshmen": {
    sv: "Dölj för gulisar",
    fi: "Piilota ensimmäisen vuoden opiskelijoilta",
  },
  "{language} title": {
    sv: "{language}-titel",
    fi: "{language}-otsikko",
  },
  "Documents ({count})": {
    sv: "Dokument ({count})",
    fi: "Dokumentit ({count})",
  },
  "{count} collection": {
    sv: "{count} samling",
    fi: "{count} kokoelma",
  },
  "{count} collections": {
    sv: "{count} samlingar",
    fi: "{count} kokoelmaa",
  },
  "{count} document": {
    sv: "{count} dokument",
    fi: "{count} dokumentti",
  },
  "{count} documents": {
    sv: "{count} dokument",
    fi: "{count} dokumenttia",
  },
  collections: {
    sv: "samlingar",
    fi: "kokoelmia",
  },
  documents: {
    sv: "dokument",
    fi: "dokumenttia",
  },
  "Type: {type}": {
    sv: "Typ: {type}",
    fi: "Tyyppi: {type}",
  },
  "Freshmen: {value}": {
    sv: "Gulisar: {value}",
    fi: "Ensimmäisen vuoden opiskelijat: {value}",
  },
  "Organize member documents and public archive files into collections.": {
    sv: "Organisera medlemsdokument och offentliga arkivfiler i samlingar.",
    fi: "Järjestä jäsendokumentit ja julkiset arkistotiedostot kokoelmiin.",
  },
  "Open a collection to edit its details or manage uploaded documents.": {
    sv: "Öppna en samling för att redigera dess uppgifter eller hantera uppladdade dokument.",
    fi: "Avaa kokoelma muokataksesi sen tietoja tai hallitaksesi ladattuja dokumentteja.",
  },
  "No collections match these filters": {
    sv: "Inga samlingar matchar dessa filter",
    fi: "Yksikään kokoelma ei vastaa näitä suodattimia",
  },
  "No archive collections yet": {
    sv: "Inga arkivsamlingar ännu",
    fi: "Ei arkistokokoelmia vielä",
  },
  "Create a collection, then upload documents into it.": {
    sv: "Skapa en samling och ladda sedan upp dokument i den.",
    fi: "Luo kokoelma ja lataa sitten dokumentteja siihen.",
  },
  "Create a collection, then upload its documents on the collection page.": {
    sv: "Skapa en samling och ladda sedan upp dess dokument på samlingssidan.",
    fi: "Luo kokoelma ja lataa sen dokumentit kokoelmasivulla.",
  },
  "You do not have permission to view the archive.": {
    sv: "Du har inte behörighet att se arkivet.",
    fi: "Sinulla ei ole oikeutta tarkastella arkistoa.",
  },
  "You do not have permission to create archive collections.": {
    sv: "Du har inte behörighet att skapa arkivsamlingar.",
    fi: "Sinulla ei ole oikeutta luoda arkistokokoelmia.",
  },
  "You do not have permission to view archive collections.": {
    sv: "Du har inte behörighet att se arkivsamlingar.",
    fi: "Sinulla ei ole oikeutta tarkastella arkistokokoelmia.",
  },
  "You do not have permission to view archive documents.": {
    sv: "Du har inte behörighet att se arkivdokument.",
    fi: "Sinulla ei ole oikeutta tarkastella arkistodokumentteja.",
  },
  "Enter the Swedish collection title before creating the collection.": {
    sv: "Ange samlingens svenska titel innan du skapar samlingen.",
    fi: "Anna kokoelman ruotsinkielinen otsikko ennen kokoelman luomista.",
  },
  "Enter the Swedish collection title before saving.": {
    sv: "Ange samlingens svenska titel innan du sparar.",
    fi: "Anna kokoelman ruotsinkielinen otsikko ennen tallentamista.",
  },
  "Could not create the collection. Check that the slug is unique and review the fields.": {
    sv: "Det gick inte att skapa samlingen. Kontrollera att sluggen är unik och granska fälten.",
    fi: "Kokoelman luominen epäonnistui. Varmista, että tunniste on yksilöllinen, ja tarkista kentät.",
  },
  "The collection could not be saved.": {
    sv: "Samlingen kunde inte sparas.",
    fi: "Kokoelmaa ei voitu tallentaa.",
  },
  "Could not save the collection. Check the fields and try again.": {
    sv: "Det gick inte att spara samlingen. Kontrollera fälten och försök igen.",
    fi: "Kokoelman tallentaminen epäonnistui. Tarkista kentät ja yritä uudelleen.",
  },
  "Could not delete the collection.": {
    sv: "Det gick inte att ta bort samlingen.",
    fi: "Kokoelman poistaminen epäonnistui.",
  },
  "Member archive: /archive/documents/{slug} · {count} document": {
    sv: "Medlemsarkiv: /archive/documents/{slug} · {count} dokument",
    fi: "Jäsenarkisto: /archive/documents/{slug} · {count} dokumentti",
  },
  "Member archive: /archive/documents/{slug} · {count} documents": {
    sv: "Medlemsarkiv: /archive/documents/{slug} · {count} dokument",
    fi: "Jäsenarkisto: /archive/documents/{slug} · {count} dokumenttia",
  },
  "Public files collection · {count} document": {
    sv: "Samling med offentliga filer · {count} dokument",
    fi: "Julkisten tiedostojen kokoelma · {count} dokumentti",
  },
  "Public files collection · {count} documents": {
    sv: "Samling med offentliga filer · {count} dokument",
    fi: "Julkisten tiedostojen kokoelma · {count} dokumenttia",
  },
  "Deleting a collection also removes all document records from this collection.": {
    sv: "När en samling tas bort försvinner även alla dokumentposter från samlingen.",
    fi: "Kokoelman poistaminen poistaa myös kaikki tämän kokoelman dokumenttitietueet.",
  },
  "Permanently delete this collection and its documents? This cannot be undone.": {
    sv: "Ta bort den här samlingen och dess dokument permanent? Detta kan inte ångras.",
    fi: "Poistetaanko tämä kokoelma ja sen dokumentit pysyvästi? Tätä ei voi perua.",
  },
  "Used in the public URL: /archive/documents/<slug>.": {
    sv: "Används i den publika URL:en: /archive/documents/<slug>.",
    fi: "Käytetään julkisessa URL-osoitteessa: /archive/documents/<slug>.",
  },
  "Used in the public URL: /archive/documents/&lt;slug&gt;.": {
    sv: "Används i den publika URL:en: /archive/documents/<slug>.",
    fi: "Käytetään julkisessa URL-osoitteessa: /archive/documents/<slug>.",
  },
  "Freshmen cannot see this collection in the member archive.": {
    sv: "Gulisar ser inte den här samlingen i medlemsarkivet.",
    fi: "Ensimmäisen vuoden opiskelijat eivät näe tätä kokoelmaa jäsenarkistossa.",
  },
  "Listed in the member archive, where members can download its documents.": {
    sv: "Visas i medlemsarkivet, där medlemmar kan ladda ner dokumenten.",
    fi: "Näkyy jäsenarkistossa, jossa jäsenet voivat ladata dokumentit.",
  },
  "Stored as public archive files instead of member archive documents.": {
    sv: "Lagras som offentliga arkivfiler istället för medlemsarkivsdokument.",
    fi: "Tallennetaan julkisina arkistotiedostoina jäsenarkistodokumenttien sijaan.",
  },
  "Uploading {index} of {total}: {name}": {
    sv: "Laddar upp {index} av {total}: {name}",
    fi: "Ladataan {index}/{total}: {name}",
  },
  "Document uploaded.": {
    sv: "Dokumentet laddades upp.",
    fi: "Dokumentti ladattu.",
  },
  "{count} document uploaded.": {
    sv: "{count} dokument laddades upp.",
    fi: "{count} dokumentti ladattu.",
  },
  "{count} documents uploaded.": {
    sv: "{count} dokument laddades upp.",
    fi: "{count} dokumenttia ladattu.",
  },
  "unknown error": {
    sv: "okänt fel",
    fi: "tuntematon virhe",
  },
  "Could not upload the documents.": {
    sv: "Det gick inte att ladda upp dokumenten.",
    fi: "Dokumenttien lataaminen epäonnistui.",
  },
  "{count} document uploaded, then the upload failed: {error}": {
    sv: "{count} dokument laddades upp, sedan misslyckades uppladdningen: {error}",
    fi: "{count} dokumentti ladattiin, ja sitten lataus epäonnistui: {error}",
  },
  "{count} documents uploaded, then the upload failed: {error}": {
    sv: "{count} dokument laddades upp, sedan misslyckades uppladdningen: {error}",
    fi: "{count} dokumenttia ladattiin, ja sitten lataus epäonnistui: {error}",
  },
  "The document could not be found.": {
    sv: "Dokumentet hittades inte.",
    fi: "Dokumenttia ei löytynyt.",
  },
  'Document "{title}" deleted.': {
    sv: 'Dokumentet "{title}" togs bort.',
    fi: 'Dokumentti "{title}" poistettiin.',
  },
  "Could not delete the document.": {
    sv: "Det gick inte att ta bort dokumentet.",
    fi: "Dokumentin poistaminen epäonnistui.",
  },
  "Search documents": {
    sv: "Sök dokument",
    fi: "Hae dokumentteja",
  },
  "Search document title or file key": {
    sv: "Sök dokumenttitel eller filnyckel",
    fi: "Hae dokumentin otsikolla tai tiedostoavaimella",
  },
  "Upload files to this collection and remove documents you no longer need.": {
    sv: "Ladda upp filer till den här samlingen och ta bort dokument du inte längre behöver.",
    fi: "Lataa tiedostoja tähän kokoelmaan ja poista dokumentit, joita et enää tarvitse.",
  },
  "Upload documents": {
    sv: "Ladda upp dokument",
    fi: "Lataa dokumentteja",
  },
  "No documents match this search": {
    sv: "Inga dokument matchar den här sökningen",
    fi: "Yksikään dokumentti ei vastaa tätä hakua",
  },
  "No documents yet": {
    sv: "Inga dokument ännu",
    fi: "Ei dokumentteja vielä",
  },
  "Try a different title or file key.": {
    sv: "Prova en annan titel eller filnyckel.",
    fi: "Kokeile toista otsikkoa tai tiedostoavainta.",
  },
  "Upload PDFs, images, or other files to make them available in this collection.": {
    sv: "Ladda upp PDF-filer, bilder eller andra filer för att göra dem tillgängliga i den här samlingen.",
    fi: "Lataa PDF-tiedostoja, kuvia tai muita tiedostoja, jotta ne ovat saatavilla tässä kokoelmassa.",
  },
  Added: {
    sv: "Tillagd",
    fi: "Lisätty",
  },
  "Added {date}": {
    sv: "Tillagd {date}",
    fi: "Lisätty {date}",
  },
  "Could not prepare the document upload.": {
    sv: "Det gick inte att förbereda dokumentuppladdningen.",
    fi: "Dokumentin latauksen valmistelu epäonnistui.",
  },
  "Could not upload the document.": {
    sv: "Det gick inte att ladda upp dokumentet.",
    fi: "Dokumentin lataaminen epäonnistui.",
  },
  "Could not confirm the document upload.": {
    sv: "Det gick inte att bekräfta dokumentuppladdningen.",
    fi: "Dokumentin latauksen vahvistaminen epäonnistui.",
  },
  "All collections": {
    sv: "Alla samlingar",
    fi: "Kaikki kokoelmat",
  },
  "Delete collection": {
    sv: "Ta bort samling",
    fi: "Poista kokoelma",
  },
  "Collection not found": {
    sv: "Samlingen hittades inte",
    fi: "Kokoelmaa ei löytynyt",
  },
  "This collection may have been deleted or the link is out of date.": {
    sv: "Samlingen kan ha tagits bort eller så är länken gammal.",
    fi: "Kokoelma on saatettu poistaa tai linkki on vanhentunut.",
  },
  "Collection sections": {
    sv: "Samlingsavsnitt",
    fi: "Kokoelman osiot",
  },
  "Title, URL slug, collection type, and freshman access.": {
    sv: "Titel, URL-slug, samlingstyp och gulisåtkomst.",
    fi: "Otsikko, URL-tunniste, kokoelmatyyppi ja ensimmäisen vuoden opiskelijoiden käyttöoikeus.",
  },
  "You have view access to this collection.": {
    sv: "Du har läsbehörighet till den här samlingen.",
    fi: "Sinulla on lukuoikeus tähän kokoelmaan.",
  },
  "Collection title": {
    sv: "Samlingens titel",
    fi: "Kokoelman otsikko",
  },
  "Search collection title or slug": {
    sv: "Sök samlingstitel eller slug",
    fi: "Hae kokoelman otsikolla tai tunnisteella",
  },
  "A collection with this slug already exists. Choose another slug.": {
    sv: "En samling med denna slug finns redan. Välj en annan slug.",
    fi: "Kokoelma tällä tunnisteella on jo olemassa. Valitse toinen tunniste.",
  },
  Freshmen: {
    sv: "Gulisar",
    fi: "Ensimmäisen vuoden opiskelijat",
  },
  "Hidden from freshmen": {
    sv: "Dold för gulisar",
    fi: "Piilotettu ensimmäisen vuoden opiskelijoilta",
  },
  "Any freshman access": {
    sv: "All gulisåtkomst",
    fi: "Mikä tahansa ensimmäisen vuoden käyttöoikeus",
  },
  "Visible to freshmen": {
    sv: "Synlig för gulisar",
    fi: "Näkyy ensimmäisen vuoden opiskelijoille",
  },
  Documents: {
    sv: "Dokument",
    fi: "Dokumentit",
  },
  Document: {
    sv: "Dokument",
    fi: "Dokumentti",
  },
  "Collection type cannot be changed while documents are stored in this collection.": {
    sv: "Samlingstypen kan inte ändras medan dokument finns lagrade i samlingen.",
    fi: "Kokoelman tyyppiä ei voi muuttaa, kun kokoelmassa on tallennettuja asiakirjoja.",
  },
  "Copy public URL": {
    sv: "Kopiera publik URL",
    fi: "Kopioi julkinen URL",
  },
  "Could not copy the URL.": {
    sv: "Det gick inte att kopiera URL:en.",
    fi: "URL-osoitetta ei voitu kopioida.",
  },
  "Could not rename the document.": {
    sv: "Det gick inte att byta namn på dokumentet.",
    fi: "Asiakirjaa ei voitu nimetä uudelleen.",
  },
  "Could not save the document.": {
    sv: "Det gick inte att spara dokumentet.",
    fi: "Asiakirjaa ei voitu tallentaa.",
  },
  "Document renamed.": {
    sv: "Dokumentets namn ändrades.",
    fi: "Asiakirja nimettiin uudelleen.",
  },
  "Document title": {
    sv: "Dokumenttitel",
    fi: "Asiakirjan otsikko",
  },
  "Enter a document title before saving.": {
    sv: "Ange en dokumenttitel innan du sparar.",
    fi: "Anna asiakirjan otsikko ennen tallentamista.",
  },
  Rename: {
    sv: "Byt namn",
    fi: "Nimeä uudelleen",
  },
  "The document could not be updated.": {
    sv: "Dokumentet kunde inte uppdateras.",
    fi: "Asiakirjaa ei voitu päivittää.",
  },
});

export const { sv, fi } = splitAdminPhrases(PHRASES);
