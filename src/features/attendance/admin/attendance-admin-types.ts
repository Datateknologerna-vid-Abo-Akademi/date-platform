import type {
  getAttendanceEventAdminFn,
  getAttendanceMeetingReportAdminFn,
} from "@/features/attendance/server-fns";

export type AttendanceEventAdmin = NonNullable<
  Awaited<ReturnType<typeof getAttendanceEventAdminFn>>
>;

export type AttendanceMeetingReportAdmin = NonNullable<
  Awaited<ReturnType<typeof getAttendanceMeetingReportAdminFn>>
>;

export type AttendanceEventPermissions = {
  canChange: boolean;
  canDelete: boolean;
  canEditChanges: boolean;
  canViewPolls: boolean;
};

export type AttendanceEventData = {
  event: AttendanceEventAdmin;
  report: AttendanceMeetingReportAdmin;
  permissions: AttendanceEventPermissions;
};

export type AttendanceAdminNotice = {
  tone: "success" | "error";
  message: string;
};
