export {
  getMemberEffectivePermissions,
  grantDirectPermission,
  listPermissionCataloguePage,
  type PermissionCatalogueAdminListParams,
  revokeDirectPermission,
  syncPermissionCatalogue,
} from "./services/assignments";
export {
  type AdminAuditLogPageParams,
  type AdminAuditLogVisibilityScope,
  listAdminAuditLogPage,
  resolveAdminAuditLogVisibilityScope,
} from "./services/audit";
export {
  addMemberToGroup,
  assertActorCanAssignGroupByName,
  removeMemberFromGroup,
  setMemberGroups,
} from "./services/group-members";
export {
  createStaffGroup,
  deleteStaffGroup,
  getStaffGroupDetail,
  listStaffGroups,
  listStaffGroupsPage,
  type StaffGroupAdminListParams,
  searchGroupCandidateMembers,
  updateStaffGroup,
} from "./services/groups";
export {
  assertActorDominatesTargetMember,
  assertActorDominatesTargetMembers,
  getMemberMembershipTypeName,
  PermissionGuardError,
} from "./services/guards";
