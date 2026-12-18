import { fi as adsFi, sv as adsSv } from "./ads";
import { fi as alumniFi, sv as alumniSv } from "./alumni";
import { fi as archiveFi, sv as archiveSv } from "./archive";
import { fi as eventsFi, sv as eventsSv } from "./events";
import { fi as expensesFi, sv as expensesSv } from "./expenses";
import { fi as membershipTypesFi, sv as membershipTypesSv } from "./membership-types";
import { fi as navigationFi, sv as navigationSv } from "./navigation";
import { fi as pagesFi, sv as pagesSv } from "./pages";
import { fi as paymentsFi, sv as paymentsSv } from "./payments";
import { fi as subscriptionsFi, sv as subscriptionsSv } from "./subscriptions";

export const APP_SV: Record<string, string> = {
  ...adsSv,
  ...alumniSv,
  ...archiveSv,
  ...paymentsSv,
  ...eventsSv,
  ...expensesSv,
  ...pagesSv,
  ...navigationSv,
  ...membershipTypesSv,
  ...subscriptionsSv,
};

export const APP_FI: Record<string, string> = {
  ...adsFi,
  ...alumniFi,
  ...archiveFi,
  ...paymentsFi,
  ...eventsFi,
  ...expensesFi,
  ...pagesFi,
  ...navigationFi,
  ...membershipTypesFi,
  ...subscriptionsFi,
};
