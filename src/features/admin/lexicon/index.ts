import { fi as adsFi, sv as adsSv } from "./ads";
import { fi as alumniFi, sv as alumniSv } from "./alumni";
import { fi as archiveFi, sv as archiveSv } from "./archive";
import { fi as attendanceFi, sv as attendanceSv } from "./attendance";
import { fi as billingFi, sv as billingSv } from "./billing";
import { fi as bookingFi, sv as bookingSv } from "./booking";
import { fi as ctfFi, sv as ctfSv } from "./ctf";
import { fi as eventsFi, sv as eventsSv } from "./events";
import { fi as exambankFi, sv as exambankSv } from "./exambank";
import { fi as expensesFi, sv as expensesSv } from "./expenses";
import { fi as feedbackFi, sv as feedbackSv } from "./feedback";
import { fi as functionariesFi, sv as functionariesSv } from "./functionaries";
import { fi as galleryFi, sv as gallerySv } from "./gallery";
import { fi as harassmentFi, sv as harassmentSv } from "./harassment";
import { fi as instagramFi, sv as instagramSv } from "./instagram";
import { fi as klotterplanketFi, sv as klotterplanketSv } from "./klotterplanket";
import { fi as luciaFi, sv as luciaSv } from "./lucia";
import { fi as membersFi, sv as membersSv } from "./members";
import { fi as membershipTypesFi, sv as membershipTypesSv } from "./membership-types";
import { fi as navigationFi, sv as navigationSv } from "./navigation";
import { fi as newsFi, sv as newsSv } from "./news";
import { fi as pagesFi, sv as pagesSv } from "./pages";
import { fi as paymentsFi, sv as paymentsSv } from "./payments";
import { fi as pollsFi, sv as pollsSv } from "./polls";
import { fi as publicationsFi, sv as publicationsSv } from "./publications";
import { fi as settingsFi, sv as settingsSv } from "./settings";
import { fi as subscriptionsFi, sv as subscriptionsSv } from "./subscriptions";

export const APP_SV: Record<string, string> = {
  ...adsSv,
  ...alumniSv,
  ...archiveSv,
  ...attendanceSv,
  ...billingSv,
  ...bookingSv,
  ...ctfSv,
  ...exambankSv,
  ...feedbackSv,
  ...functionariesSv,
  ...gallerySv,
  ...harassmentSv,
  ...instagramSv,
  ...klotterplanketSv,
  ...luciaSv,
  ...membersSv,
  ...newsSv,
  ...paymentsSv,
  ...eventsSv,
  ...expensesSv,
  ...pagesSv,
  ...navigationSv,
  ...membershipTypesSv,
  ...pollsSv,
  ...publicationsSv,
  ...settingsSv,
  ...subscriptionsSv,
};

export const APP_FI: Record<string, string> = {
  ...adsFi,
  ...alumniFi,
  ...archiveFi,
  ...attendanceFi,
  ...billingFi,
  ...bookingFi,
  ...ctfFi,
  ...exambankFi,
  ...feedbackFi,
  ...functionariesFi,
  ...galleryFi,
  ...harassmentFi,
  ...instagramFi,
  ...klotterplanketFi,
  ...luciaFi,
  ...membersFi,
  ...newsFi,
  ...paymentsFi,
  ...eventsFi,
  ...expensesFi,
  ...pagesFi,
  ...navigationFi,
  ...membershipTypesFi,
  ...pollsFi,
  ...publicationsFi,
  ...settingsFi,
  ...subscriptionsFi,
};
