import type { Workspace } from "./model.ts";
import type { RoleAccessPolicy } from "./role-access.ts";

export type NativeAndroidWorkspaceHandoff = {
  me: Pick<Workspace["me"], "id" | "email" | "fullName" | "role" | "active" | "isDeputy" | "privStaff" | "delegatedResponsibilities">;
  roleAccess: RoleAccessPolicy;
};

/**
 * Creates the intentionally small Stage-1 handoff consumed by Android's strict
 * NativeWorkspaceDto boundary. Credentials, tokens, and module records never
 * enter this payload.
 */
export function createNativeAndroidWorkspaceHandoff(workspace: Workspace): NativeAndroidWorkspaceHandoff {
  return {
    me: {
      id: workspace.me.id,
      email: workspace.me.email,
      fullName: workspace.me.fullName,
      role: workspace.me.role,
      active: workspace.me.active,
      isDeputy: workspace.me.isDeputy,
      privStaff: workspace.me.privStaff,
      delegatedResponsibilities: workspace.me.delegatedResponsibilities,
    },
    roleAccess: workspace.roleAccess,
  };
}
