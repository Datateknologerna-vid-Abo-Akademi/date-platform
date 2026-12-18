import { z } from "zod";

/**
 * Subset of Django `manage.py dumpdata` JSON fixture objects supported by the
 * repeatable Django -> Cloudflare D1 migration pipeline.
 */
export const DjangoDumpObjectSchema = z.object({
  model: z.string(),
  pk: z.union([z.number().int(), z.string()]),
  fields: z.record(z.string(), z.unknown()),
});

export type DjangoDumpObject = z.infer<typeof DjangoDumpObjectSchema>;

export const DjangoDumpArraySchema = z.array(DjangoDumpObjectSchema);

export interface MappedSqlStatement {
  table: string;
  sql: string;
}

export interface MigrationReport {
  association: string;
  counts: {
    staffGroups: number;
    staffGroupPermissions: number;
    staffGroupMembers: number;
    memberPermissions: number;
    membershipTypes: number;
    subscriptions: number;
    users: number;
    subscriptionPayments: number;
    pollVotes: number;
    events: number;
    eventRegistrationFields: number;
    attendees: number;
    billingConfigurations: number;
    invoices: number;
    staticPages: number;
    newsCategories: number;
    newsPosts: number;
    navigationItems: number;
    adBanners: number;
    instagramEmbeds: number;
    functionaryRoles: number;
    functionaryAssignments: number;
    feedbackRecipients: number;
    feedbackSubmissions: number;
    feedbackSettings: number;
    harassmentRecipients: number;
    harassmentReports: number;
    galleryAlbums: number;
    galleryPhotos: number;
    archiveCollections: number;
    archiveDocuments: number;
    examArchives: number;
    examFiles: number;
    publicationCollections: number;
    publicationCollectionAllowedTypes: number;
    publications: number;
    pollQuestions: number;
    pollChoices: number;
    bookingRooms: number;
    roomClosures: number;
    roomBookings: number;
    bookingSettings: number;
    expenseClaims: number;
    expenseReceipts: number;
    alumniRecipients: number;
    alumniUpdateTokens: number;
    attendanceEvents: number;
    attendanceNonMembers: number;
    attendanceChanges: number;
    attendancePolls: number;
    examBankSettings: number;
    ctfEvents: number;
    ctfFlags: number;
    ctfPostMortems: number;
    ctfGuesses: number;
    klotterPosts: number;
    luciaCandidates: number;
    twoFactorDevices: number;
    backupCodes: number;
    passkeys: number;
    skipped: number;
  };
  warnings: string[];
  statements: MappedSqlStatement[];
}
