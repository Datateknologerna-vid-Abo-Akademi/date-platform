export type ExamBankLocale = "sv" | "en" | "fi";

export interface ExamBankCopy {
  title: string;
  addArchive: string;
  uploadExam: string;
  allArchives: string;
  accessTitle: string;
  loginRequired: string;
  loginRequiredArchive: string;
  loginRequiredAdd: string;
  loginRequiredUpload: string;
  eligibilityRequired: string;
  eligibilityRequiredArchive: string;
  eligibilityRequiredAdd: string;
  eligibilityRequiredUpload: string;
  passwordRequired: string;
  passwordRequiredArchive: string;
  passwordRequiredAdd: string;
  passwordRequiredUpload: string;
  disabled: string;
  signIn: string;
  unlock: string;
  rateLimited: string;
  invalidPassword: string;
  passwordPlaceholder: string;
  noArchives: string;
  noFiles: string;
  download: string;
  unavailable: string;
  courseArchive: string;
  archiveMissing: string;
  addArchiveTitle: string;
  addArchiveHint: string;
  archiveTitleLabel: string;
  createArchive: string;
  archiveCreateError: string;
  archiveSlugConflict: string;
  archiveAccessDenied: string;
  uploadTitle: string;
  uploadHint: string;
  examTitleLabel: string;
  examFilesLabel: string;
  upload: string;
  uploading: string;
  chooseFile: string;
  uploadError: string;
  uploadAccessDenied: string;
  archiveNotFound: string;
  openExamBank: string;
}

const COPY: Record<ExamBankLocale, ExamBankCopy> = {
  sv: {
    title: "Tentarkiv",
    addArchive: "Lägg till arkiv",
    uploadExam: "Lägg till tentamen",
    allArchives: "Alla tentarkiv",
    accessTitle: "Tentarkiv",
    loginRequired: "Logga in med ett aktivt medlemskonto för att se tentarkivet.",
    loginRequiredArchive: "Logga in med ett aktivt medlemskonto för att öppna detta arkiv.",
    loginRequiredAdd: "Logga in med ett aktivt medlemskonto för att lägga till arkiv.",
    loginRequiredUpload: "Logga in med ett aktivt medlemskonto för att ladda upp tentor.",
    eligibilityRequired: "Denna förening kräver arkivbehörighet innan tentarkivet öppnas.",
    eligibilityRequiredArchive: "Denna förening kräver arkivbehörighet innan arkivet kan öppnas.",
    eligibilityRequiredAdd: "Denna förening kräver arkivbehörighet innan du kan lägga till arkiv.",
    eligibilityRequiredUpload:
      "Denna förening kräver arkivbehörighet innan du kan ladda upp tentor.",
    passwordRequired: "Ange det gemensamma lösenordet för tentarkivet för att fortsätta.",
    passwordRequiredArchive:
      "Ange det gemensamma lösenordet för tentarkivet för att öppna arkivet.",
    passwordRequiredAdd: "Lås upp tentarkivet innan du lägger till arkiv.",
    passwordRequiredUpload: "Lås upp tentarkivet innan du laddar upp tentor.",
    disabled: "Tentarkivet är inte tillgängligt för denna förening.",
    signIn: "Logga in",
    unlock: "Lås upp",
    rateLimited: "För många försök. Försök igen om 15 minuter.",
    invalidPassword: "Fel lösenord.",
    passwordPlaceholder: "Lösenord för tentarkiv",
    noArchives: "Inga tentarkiv är tillgängliga ännu.",
    noFiles: "Inga tentor i detta arkiv ännu.",
    download: "Ladda ner",
    unavailable: "Inte tillgänglig",
    courseArchive: "Kursarkiv",
    archiveMissing: "Tentarkivet kunde inte hittas.",
    addArchiveTitle: "Lägg till arkiv",
    addArchiveHint: "Namnge arkivet enligt kursnamn. t.ex. Ingenjörsmatematik 1",
    archiveTitleLabel: "Arkivets namn",
    createArchive: "Skapa arkiv",
    archiveCreateError: "Kunde inte skapa arkivet.",
    archiveSlugConflict: "Kunde inte skapa arkivet. Prova ett annat namn.",
    archiveAccessDenied: "Du saknar behörighet att lägga till arkiv.",
    uploadTitle: "Lägg till tentamen",
    uploadHint: 'Namnge tenten: "tent DD.MM.YYYY"',
    examTitleLabel: "Tentans namn",
    examFilesLabel: "Tentor",
    upload: "Ladda upp",
    uploading: "Laddar upp...",
    chooseFile: "Välj minst en fil.",
    uploadError: "Kunde inte ladda upp tentorna.",
    uploadAccessDenied: "Du saknar behörighet att ladda upp tentor.",
    archiveNotFound: "Arkivet kunde inte hittas.",
    openExamBank: "Öppna tentarkivet",
  },
  en: {
    title: "Exam bank",
    addArchive: "Add archive",
    uploadExam: "Upload exam",
    allArchives: "All exam archives",
    accessTitle: "Exam bank",
    loginRequired: "Sign in with an active member account to browse the exam bank.",
    loginRequiredArchive: "Sign in with an active member account to open this archive.",
    loginRequiredAdd: "Sign in with an active member account to add exam archives.",
    loginRequiredUpload: "Sign in with an active member account to upload exam files.",
    eligibilityRequired:
      "This association requires archive eligibility before the exam bank opens.",
    eligibilityRequiredArchive:
      "This association requires archive eligibility before this archive opens.",
    eligibilityRequiredAdd:
      "This association requires archive eligibility before you can add exam archives.",
    eligibilityRequiredUpload:
      "This association requires archive eligibility before you can upload exam files.",
    passwordRequired: "Enter the shared exam-bank password to continue.",
    passwordRequiredArchive: "Enter the shared exam-bank password to open this archive.",
    passwordRequiredAdd: "Unlock the exam bank before adding exam archives.",
    passwordRequiredUpload: "Unlock the exam bank before uploading exam files.",
    disabled: "The exam bank is not available for this association.",
    signIn: "Sign in",
    unlock: "Unlock",
    rateLimited: "Too many attempts. Try again in 15 minutes.",
    invalidPassword: "Incorrect password.",
    passwordPlaceholder: "Exam bank password",
    noArchives: "No exam archives are available yet.",
    noFiles: "No exam files in this archive yet.",
    download: "Download",
    unavailable: "Unavailable",
    courseArchive: "Course archive",
    archiveMissing: "This exam archive could not be found.",
    addArchiveTitle: "Add exam archive",
    addArchiveHint: "Name the archive by course, for example Calculus 1.",
    archiveTitleLabel: "Archive title",
    createArchive: "Create archive",
    archiveCreateError: "Could not create the archive.",
    archiveSlugConflict: "Could not create the archive. Try a different title.",
    archiveAccessDenied: "Exam bank access is required to add an archive.",
    uploadTitle: "Upload exam",
    uploadHint: "Name the exam, for example exam 01.12.2026.",
    examTitleLabel: "Exam title",
    examFilesLabel: "Exam files",
    upload: "Upload",
    uploading: "Uploading...",
    chooseFile: "Choose at least one file.",
    uploadError: "Could not upload the exam files.",
    uploadAccessDenied: "Exam bank access is required to upload exam files.",
    archiveNotFound: "The exam archive could not be found.",
    openExamBank: "Open the exam bank",
  },
  fi: {
    title: "Tenttiarkisto",
    addArchive: "Lisää arkisto",
    uploadExam: "Lisää tentti",
    allArchives: "Kaikki tenttiarkistot",
    accessTitle: "Tenttiarkisto",
    loginRequired: "Kirjaudu sisään aktiivisella jäsentunnuksella selataksesi tenttiarkistoa.",
    loginRequiredArchive:
      "Kirjaudu sisään aktiivisella jäsentunnuksella avataksesi tämän arkiston.",
    loginRequiredAdd: "Kirjaudu sisään aktiivisella jäsentunnuksella lisätäksesi arkistoja.",
    loginRequiredUpload: "Kirjaudu sisään aktiivisella jäsentunnuksella ladataksesi tenttejä.",
    eligibilityRequired:
      "Tämä yhdistys vaatii arkistokelpoisuuden ennen tenttiarkiston avautumista.",
    eligibilityRequiredArchive:
      "Tämä yhdistys vaatii arkistokelpoisuuden ennen tämän arkiston avautumista.",
    eligibilityRequiredAdd:
      "Tämä yhdistys vaatii arkistokelpoisuuden ennen kuin voit lisätä arkistoja.",
    eligibilityRequiredUpload:
      "Tämä yhdistys vaatii arkistokelpoisuuden ennen kuin voit ladata tenttejä.",
    passwordRequired: "Anna tenttiarkiston yhteinen salasana jatkaaksesi.",
    passwordRequiredArchive: "Anna tenttiarkiston yhteinen salasana avataksesi arkiston.",
    passwordRequiredAdd: "Avaa tenttiarkisto ennen arkiston lisäämistä.",
    passwordRequiredUpload: "Avaa tenttiarkisto ennen tenttien lataamista.",
    disabled: "Tenttiarkisto ei ole saatavilla tälle yhdistykselle.",
    signIn: "Kirjaudu sisään",
    unlock: "Avaa lukitus",
    rateLimited: "Liian monta yritystä. Yritä uudelleen 15 minuutin kuluttua.",
    invalidPassword: "Väärä salasana.",
    passwordPlaceholder: "Tenttiarkiston salasana",
    noArchives: "Tenttiarkistoja ei ole vielä saatavilla.",
    noFiles: "Tässä arkistossa ei ole vielä tenttejä.",
    download: "Lataa",
    unavailable: "Ei saatavilla",
    courseArchive: "Kurssiarkisto",
    archiveMissing: "Tenttiarkistoa ei löytynyt.",
    addArchiveTitle: "Lisää arkisto",
    addArchiveHint: "Nimeä arkisto kurssin mukaan, esimerkiksi Analyysi 1.",
    archiveTitleLabel: "Arkiston nimi",
    createArchive: "Luo arkisto",
    archiveCreateError: "Arkiston luominen epäonnistui.",
    archiveSlugConflict: "Arkiston luominen epäonnistui. Kokeile toista nimeä.",
    archiveAccessDenied: "Sinulla ei ole oikeutta lisätä arkistoja.",
    uploadTitle: "Lisää tentti",
    uploadHint: 'Nimeä tentti: "tentti PP.KK.VVVV"',
    examTitleLabel: "Tentin nimi",
    examFilesLabel: "Tentit",
    upload: "Lataa",
    uploading: "Ladataan...",
    chooseFile: "Valitse vähintään yksi tiedosto.",
    uploadError: "Tenttien lataaminen epäonnistui.",
    uploadAccessDenied: "Sinulla ei ole oikeutta ladata tenttejä.",
    archiveNotFound: "Arkistoa ei löytynyt.",
    openExamBank: "Avaa tenttiarkisto",
  },
};

export function getExamBankCopy(locale: string): ExamBankCopy {
  if (locale === "en") return COPY.en;
  if (locale === "fi") return COPY.fi;
  return COPY.sv;
}
