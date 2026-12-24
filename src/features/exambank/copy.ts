import { m } from "@/paraglide/messages";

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

export function getExamBankCopy(locale: string): ExamBankCopy {
  const opts: { locale: ExamBankLocale } = {
    locale: locale === "en" ? "en" : locale === "fi" ? "fi" : "sv",
  };
  return {
    title: m.exambank_title({}, opts),
    addArchive: m.exambank_add_archive({}, opts),
    uploadExam: m.exambank_upload_exam({}, opts),
    allArchives: m.exambank_all_archives({}, opts),
    accessTitle: m.exambank_access_title({}, opts),
    loginRequired: m.exambank_login_required({}, opts),
    loginRequiredArchive: m.exambank_login_required_archive({}, opts),
    loginRequiredAdd: m.exambank_login_required_add({}, opts),
    loginRequiredUpload: m.exambank_login_required_upload({}, opts),
    eligibilityRequired: m.exambank_eligibility_required({}, opts),
    eligibilityRequiredArchive: m.exambank_eligibility_required_archive({}, opts),
    eligibilityRequiredAdd: m.exambank_eligibility_required_add({}, opts),
    eligibilityRequiredUpload: m.exambank_eligibility_required_upload({}, opts),
    passwordRequired: m.exambank_password_required({}, opts),
    passwordRequiredArchive: m.exambank_password_required_archive({}, opts),
    passwordRequiredAdd: m.exambank_password_required_add({}, opts),
    passwordRequiredUpload: m.exambank_password_required_upload({}, opts),
    disabled: m.exambank_disabled({}, opts),
    signIn: m.exambank_sign_in({}, opts),
    unlock: m.exambank_unlock({}, opts),
    rateLimited: m.exambank_rate_limited({}, opts),
    invalidPassword: m.exambank_invalid_password({}, opts),
    passwordPlaceholder: m.exambank_password_placeholder({}, opts),
    noArchives: m.exambank_no_archives({}, opts),
    noFiles: m.exambank_no_files({}, opts),
    download: m.exambank_download({}, opts),
    unavailable: m.exambank_unavailable({}, opts),
    courseArchive: m.exambank_course_archive({}, opts),
    archiveMissing: m.exambank_archive_missing({}, opts),
    addArchiveTitle: m.exambank_add_archive_title({}, opts),
    addArchiveHint: m.exambank_add_archive_hint({}, opts),
    archiveTitleLabel: m.exambank_archive_title_label({}, opts),
    createArchive: m.exambank_create_archive({}, opts),
    archiveCreateError: m.exambank_archive_create_error({}, opts),
    archiveSlugConflict: m.exambank_archive_slug_conflict({}, opts),
    archiveAccessDenied: m.exambank_archive_access_denied({}, opts),
    uploadTitle: m.exambank_upload_title({}, opts),
    uploadHint: m.exambank_upload_hint({}, opts),
    examTitleLabel: m.exambank_exam_title_label({}, opts),
    examFilesLabel: m.exambank_exam_files_label({}, opts),
    upload: m.exambank_upload({}, opts),
    uploading: m.exambank_uploading({}, opts),
    chooseFile: m.exambank_choose_file({}, opts),
    uploadError: m.exambank_upload_error({}, opts),
    uploadAccessDenied: m.exambank_upload_access_denied({}, opts),
    archiveNotFound: m.exambank_archive_not_found({}, opts),
    openExamBank: m.exambank_open_exam_bank({}, opts),
  };
}
