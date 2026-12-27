import { alumniFeature } from "@/features/alumni/feature";
import { archiveFeature } from "@/features/archive/feature";
import { attendanceFeature } from "@/features/attendance/feature";
import { billingFeature } from "@/features/billing/feature";
import { bookingFeature } from "@/features/booking/feature";
import { ctfFeature } from "@/features/ctf/feature";
import { eventsFeature } from "@/features/events/feature";
import { exambankFeature } from "@/features/exambank/feature";
import { expensesFeature } from "@/features/expenses/feature";
import { feedbackFeature } from "@/features/feedback/feature";
import { functionariesFeature } from "@/features/functionaries/feature";
import { galleryFeature } from "@/features/gallery/feature";
import { harassmentFeature } from "@/features/harassment/feature";
import { klotterplanketFeature } from "@/features/klotterplanket/feature";
import { luciaFeature } from "@/features/lucia/feature";
import {
  adsFeature,
  instagramFeature,
  navigationFeature,
  newsFeature,
  pagesFeature,
} from "@/features/pages/feature";
import { pollsFeature } from "@/features/polls/feature";
import { publicationsFeature } from "@/features/publications/feature";

/**
 * Single registration list for all vertical feature slices.
 *
 * Adding a new feature manifest here automatically wires it into:
 * - `FEATURE_REGISTRY` (`src/platform/feature-registry.ts`)
 * - `PERMISSION_CATALOGUE` (`src/platform/permissions/catalogue.ts`)
 * - `ADMIN_APP_GROUPS` & sidebar nav (`src/features/admin/apps.ts`)
 * - `PUBLIC_ADMIN_LINK_RULES` (`src/features/admin/public-admin-link.ts`)
 *
 * Order controls sidebar appearance within each admin nav group.
 */
export const FEATURE_MANIFESTS = [
  // Workspace
  eventsFeature,
  bookingFeature,
  attendanceFeature,
  // Content
  newsFeature,
  pagesFeature,
  navigationFeature,
  adsFeature,
  instagramFeature,
  galleryFeature,
  archiveFeature,
  exambankFeature,
  publicationsFeature,
  ctfFeature,
  pollsFeature,
  // Community
  functionariesFeature,
  alumniFeature,
  feedbackFeature,
  harassmentFeature,
  klotterplanketFeature,
  luciaFeature,
  // Finance
  expensesFeature,
  billingFeature,
] as const;

export type RegisteredFeatureManifest = (typeof FEATURE_MANIFESTS)[number];

type KeysOfUnion<T> = T extends unknown ? keyof T : never;

export type FeaturePermissionKey = Extract<
  KeysOfUnion<NonNullable<RegisteredFeatureManifest["permissions"]>>,
  string
>;
