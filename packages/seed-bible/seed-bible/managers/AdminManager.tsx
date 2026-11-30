import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import type { LoginManager } from "./LoginManager";
import type { CasualOSManager, StudioMember, StudioRole } from "./OsManager";

/**
 * The CasualOS studio whose members may open the Admin page. A studio
 * "admin" can also add and remove the people in it; a studio "member" can
 * only use the page.
 */
export const ADMIN_STUDIO_ID = "8803cd50-eee3-42cc-8db4-0c1f488baf9e";

/**
 * Whether the signed-in user may open the Admin page: `"checking"` until the
 * studio list answers, `"none"` when signed out or outside the studio, else
 * their role in it.
 */
export type AdminAccess = "checking" | "none" | StudioRole;

/** A studio call that failed, with CasualOS's error code (e.g. `user_not_found`). */
export class AdminError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "AdminError";
  }
}

export interface AdminManager {
  access: ReadonlySignal<AdminAccess>;
  hasAccess: ReadonlySignal<boolean>;
  /** Only a studio admin may add or remove people. */
  canManageAdmins: ReadonlySignal<boolean>;
  /** Everyone in the admin studio; null until the first load finishes. */
  members: ReadonlySignal<StudioMember[] | null>;
  membersLoadFailed: ReadonlySignal<boolean>;
  refreshMembers: () => Promise<void>;
  /** Adds someone by the email they sign in with. Throws an `AdminError`. */
  addAdmin: (email: string, role: StudioRole) => Promise<void>;
  /** Throws an `AdminError`; CasualOS refuses removing yourself. */
  removeAdmin: (userId: string) => Promise<void>;
  /** Stops following sign-in changes. */
  dispose: () => void;
}

export function createAdminManager(
  os: CasualOSManager,
  login: Pick<LoginManager, "userId">
): AdminManager {
  const access = signal<AdminAccess>("checking");
  const members = signal<StudioMember[] | null>(null);
  const membersLoadFailed = signal(false);

  // Bumped on every sign-in change, so a slow answer for the previous
  // account can't overwrite the current one's.
  let generation = 0;

  const dispose = effect(() => {
    const userId = login.userId.value;
    const current = ++generation;
    members.value = null;
    membersLoadFailed.value = false;
    if (!userId) {
      access.value = "none";
      return;
    }
    access.value = "checking";
    void (async () => {
      let next: AdminAccess = "none";
      try {
        const result = await os.listStudios(userId);
        if (result.success) {
          next =
            result.studios.find((studio) => studio.studioId === ADMIN_STUDIO_ID)
              ?.role ?? "none";
        } else {
          console.warn("Failed to check admin access:", result.errorCode);
        }
      } catch (error) {
        console.warn("Failed to check admin access:", error);
      }
      if (current === generation) {
        access.value = next;
      }
    })();
  });

  const refreshMembers = async () => {
    const current = generation;
    try {
      const result = await os.listStudioMembers(ADMIN_STUDIO_ID);
      if (current !== generation) {
        return;
      }
      if (!result.success) {
        throw new AdminError(result.errorCode, result.errorMessage);
      }
      members.value = result.members;
      membersLoadFailed.value = false;
    } catch (error) {
      console.error("Failed to list admins:", error);
      if (current === generation) {
        membersLoadFailed.value = true;
      }
    }
  };

  const addAdmin = async (email: string, role: StudioRole) => {
    const result = await os.addStudioMember(ADMIN_STUDIO_ID, email, role);
    if (!result.success) {
      throw new AdminError(result.errorCode, result.errorMessage);
    }
    await refreshMembers();
  };

  const removeAdmin = async (userId: string) => {
    const result = await os.removeStudioMember(ADMIN_STUDIO_ID, userId);
    if (!result.success) {
      throw new AdminError(result.errorCode, result.errorMessage);
    }
    await refreshMembers();
  };

  return {
    access,
    hasAccess: computed(
      () => access.value === "admin" || access.value === "member"
    ),
    canManageAdmins: computed(() => access.value === "admin"),
    members,
    membersLoadFailed,
    refreshMembers,
    addAdmin,
    removeAdmin,
    dispose,
  };
}
